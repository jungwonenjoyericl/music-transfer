import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

async function localPort() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startServer(port, database) {
  const origin = `http://127.0.0.1:${port}`;
  const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, APP_ORIGIN: origin, MUSIC_TRANSFER_MODE: "demo", MUSIC_TRANSFER_DB_PATH: database },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  for (const stream of [next.stdout, next.stderr]) stream.on("data", (chunk) => { log += chunk; });
  const exited = once(next, "exit");
  async function stop() {
    if (next.exitCode !== null || next.signalCode !== null) return;
    next.kill("SIGTERM");
    await exited;
  }

  try {
    for (let attempt = 0; attempt < 75; attempt++) {
      if (next.exitCode !== null || next.signalCode !== null) break;
      const response = await fetch(origin, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
      if (response?.ok) {
        await response.body?.cancel();
        return stop;
      }
      await delay(100);
    }
    throw new Error(`The production server did not start.\n${log}`);
  } catch (error) {
    await stop();
    throw error;
  }
}

async function demoServer(context) {
  const directory = await mkdtemp(join(tmpdir(), "musictransfer-demo-"));
  const database = join(directory, "transfer.sqlite");
  const port = await localPort();
  const origin = `http://127.0.0.1:${port}`;
  let stopServer;
  context.after(async () => {
    await stopServer?.();
    await rm(directory, { recursive: true, force: true });
  });
  stopServer = await startServer(port, database);

  return {
    origin,
    async restart(prepare) {
      await stopServer();
      if (prepare) prepare(database);
      stopServer = await startServer(port, database);
    },
  };
}

function demoClient(origin) {
  const cookies = new Map();
  return async function request(path, body, expectedStatus = 200) {
    const headers = { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") };
    if (body !== undefined) {
      headers.Origin = origin;
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";", 1)[0];
      const separator = pair.indexOf("=");
      cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    const value = response.headers.get("Content-Type")?.startsWith("text/csv")
      ? await response.text()
      : await response.json();
    assert.equal(response.status, expectedStatus, `${path}: ${JSON.stringify(value)}`);
    return value;
  };
}

async function connect(request, providers = ["spotify", "apple"]) {
  assert.equal((await request("/api/session")).demo, true);
  for (const provider of providers) await request("/api/session", { provider });
}

async function assertAudio(origin, previewUrl) {
  assert.ok(previewUrl);
  const clip = await fetch(new URL(previewUrl, origin), { signal: AbortSignal.timeout(5000) });
  assert.equal(clip.status, 200);
  assert.match(clip.headers.get("Content-Type"), /^audio\/mpeg/);
  assert.ok((await clip.arrayBuffer()).byteLength > 1000);
}

async function finish(request, progress) {
  for (let step = 0; step < 15 && progress.state === "pending"; step++) {
    progress = await request("/api/transfer", { previewId: progress.previewId });
  }
  assert.equal(progress.state, "completed");
  return progress.result;
}

test("transfer history lists started jobs for the original browser and survives a restart", { timeout: 45_000 }, async (context) => {
  const { origin, restart } = await demoServer(context);
  const request = demoClient(origin);
  const otherBrowser = demoClient(origin);
  await Promise.all([connect(request), connect(otherBrowser)]);

  const emptyHistory = { demo: true, transfers: [] };
  assert.deepEqual(await request("/api/history"), emptyHistory);
  const page = await fetch(origin + "/history", { signal: AbortSignal.timeout(5000) });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Transfer history/);
  const preview = await request("/api/preview", { playlistId: "kvallsskiftet", direction: "spotify-to-apple" });
  assert.deepEqual(await request("/api/history"), emptyHistory);

  const selections = preview.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
  const started = await request("/api/transfer", { previewId: preview.previewId, selections });
  const pending = await request("/api/history");
  assert.equal(pending.transfers.length, 1);
  assert.deepEqual(pending.transfers[0].progress, started);
  assert.ok(pending.transfers[0].expiresAt > Date.now());
  assert.deepEqual(await otherBrowser("/api/history"), emptyHistory);

  await finish(request, started);
  await restart();
  const { transfers: [entry] } = await request("/api/history");
  assert.equal(entry.progress.state, "completed");
  assert.deepEqual(await request(`/api/transfer?previewId=${entry.progress.previewId}`), entry.progress);
  assert.deepEqual(await otherBrowser("/api/history"), emptyHistory);
});

test("demo HTTP workflows between Spotify and Apple Music, including manual matching and restart recovery", { timeout: 45_000 }, async (context) => {
  const { origin, restart } = await demoServer(context);
  const request = demoClient(origin);
  await connect(request);

  for (const [direction, successful, failing, resultId] of [
    ["spotify-to-apple", "kvallsskiftet", "nattbussen-hem", "apple-09"],
    ["apple-to-spotify", "studiofavoriter", "sena-taget", "spotify-09"],
  ]) {
    const { playlists } = await request(`/api/playlists?direction=${direction}`);
    const ids = playlists.map(({ id }) => id);
    assert.ok(ids.includes(successful) && ids.includes(failing));

    const preview = await request("/api/preview", { playlistId: successful, direction });
    const { previewId, rows } = preview;
    const statusPath = `/api/transfer?previewId=${previewId}`;
    await request("/api/transfer", { previewId }, 404);
    assert.deepEqual(rows.map(({ position }) => position), Array.from({ length: rows.length }, (_, position) => position));
    const suggested = rows.find((row) => row.track.title === "Where We Wait");
    assert.equal(suggested.status, "uncertain");
    assert.equal(suggested.selectedId, null);
    const [closest] = suggested.candidates;
    assert.equal(closest.id, resultId);
    await assertAudio(origin, closest.previewUrl);
    const { matches } = await request("/api/preview/search", { previewId, position: suggested.position, query: "Linnea Hav" });
    assert.deepEqual(matches.map(({ id }) => id), [resultId]);
    assert.equal(matches[0].previewUrl, closest.previewUrl);

    const defaults = rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
    await request("/api/transfer", {
      previewId,
      selections: defaults.map((item, index) => index === 0 ? { ...item, trackId: resultId } : item),
    }, 400);
    const selections = defaults.map((item) => item.position === suggested.position ? { ...item, trackId: resultId } : item);
    const confirmation = { previewId, selections };
    const confirmed = await request("/api/transfer", confirmation);
    assert.equal(confirmed.state, "pending");
    assert.equal(confirmed.result.copied, 0);

    // Create the destination, then restart before the first track batch.
    const checkpoint = await request("/api/transfer", { previewId });
    assert.equal(checkpoint.state, "pending");
    assert.equal(checkpoint.result.copied, 0);
    await restart();
    assert.deepEqual(await request(statusPath), checkpoint);
    assert.deepEqual(await request("/api/transfer", confirmation), checkpoint);

    const anotherBrowser = demoClient(origin);
    await connect(anotherBrowser);
    await anotherBrowser("/api/preview", { playlistId: successful, direction });
    await anotherBrowser(statusPath, undefined, 409);

    const result = await finish(request, checkpoint);
    assert.equal(result.failed, 0);
    assert.equal(result.copied, selections.filter(({ trackId }) => trackId !== null).length);
    assert.equal(result.copied + result.skipped, rows.length);
    assert.deepEqual((await request("/api/transfer", confirmation)).result, result);
    await request("/api/transfer", { previewId, selections: defaults }, 409);
    await request("/api/preview/search", { previewId, position: suggested.position, query: "Linnea Hav" }, 409);

    const partial = await request("/api/preview", { playlistId: failing, direction });
    const pending = await request("/api/transfer", {
      previewId: partial.previewId,
      selections: partial.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId })),
    });
    const partialResult = await finish(request, pending);
    assert.equal(partialResult.copied, 4);
    assert.equal(partialResult.failed, 2);
    assert.deepEqual(partialResult.failures.map(({ title }) => title), ["Blue Hour", "Blue Hour"]);
  }
});

test("demo transfers to and from SoundCloud and YouTube Music use only the selected services", { timeout: 45_000 }, async (context) => {
  const { origin } = await demoServer(context);
  const examples = {
    spotify: "kvallsskiftet",
    apple: "studiofavoriter",
    soundcloud: "nattljus",
    youtube: "sondermix",
  };
  const providers = Object.keys(examples);

  for (const source of providers) {
    for (const target of providers) {
      const includesNewProvider = [source, target].some((provider) => provider === "soundcloud" || provider === "youtube");
      if (source === target || !includesNewProvider) continue;

      const direction = `${source}-to-${target}`;
      await context.test(direction, async () => {
        const request = demoClient(origin);
        await connect(request, [source, target]);

        const status = await request("/api/session");
        for (const provider of providers) {
          assert.equal(status.providers[provider].available, true);
          assert.equal(status.providers[provider].connected, provider === source || provider === target);
        }

        const playlistId = examples[source];
        const { playlists } = await request(`/api/playlists?direction=${direction}`);
        assert.ok(playlists.some(({ id }) => id === playlistId));

        const { previewId, direction: previewDirection, playlist, rows } = await request("/api/preview", { playlistId, direction });
        assert.equal(previewDirection, direction);
        assert.equal(playlist.id, playlistId);
        assert.ok(rows.every(({ track }) => track.id.startsWith(`${source}-`)));
        assert.ok(rows.flatMap(({ candidates }) => candidates).every(({ id }) => id.startsWith(`${target}-`)));

        const suggested = rows.find(({ track }) => track.title === "Where We Wait");
        assert.ok(suggested);
        assert.equal(suggested.status, "uncertain");
        assert.equal(suggested.selectedId, null);
        const { matches } = await request("/api/preview/search", { previewId, position: suggested.position, query: "Linnea Hav" });
        assert.deepEqual(matches.map(({ id }) => id), [`${target}-09`]);
        await assertAudio(origin, matches[0].previewUrl);

        const selections = rows.map(({ position, selectedId }) => ({
          position,
          trackId: position === suggested.position ? matches[0].id : selectedId,
        }));
        const confirmed = await request("/api/transfer", { previewId, selections });
        assert.equal(confirmed.direction, direction);
        assert.equal(confirmed.state, "pending");
        const result = await finish(request, confirmed);
        assert.equal(result.name, playlist.name);
        assert.equal(result.copied, selections.filter(({ trackId }) => trackId !== null).length);
        assert.equal(result.skipped + result.copied, rows.length);
        assert.equal(result.failed, 0);

        const saved = await request(`/api/transfer?previewId=${previewId}`);
        assert.equal(saved.direction, direction);
        assert.equal(saved.state, "completed");
        assert.deepEqual(saved.result, result);
      });
    }
  }
});

test("CSV migrations need only a destination account and export unresolved original tracks", { timeout: 45_000 }, async (context) => {
  const { origin } = await demoServer(context);
  const request = demoClient(origin);
  const direction = "spotify-to-apple";
  const upload = { direction, name: "From File", csv: [
    "title,artist,duration_ms",
    "Window to the Courtyard,Signe Väst,218000",
    "So Close,Alva Jun,204000",
    "=1+1,Example,",
    "Window to the Courtyard,Signe Väst,218000",
  ].join("\n") };

  await request("/api/preview", upload, 401);
  await connect(request, ["apple"]);
  assert.equal((await request("/api/session")).providers.spotify.connected, false);
  await request("/api/preview", { ...upload, csv: "song,album\nTrack,Album" }, 400);

  const preview = await request("/api/preview", upload);
  assert.equal(preview.playlist.name, upload.name);
  assert.deepEqual(preview.rows.map(({ status }) => status), ["confident", "uncertain", "missing", "confident"]);

  const exportPath = `/api/transfer/export?previewId=${preview.previewId}`;
  const selections = preview.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
  const started = await request("/api/transfer", { previewId: preview.previewId, selections });
  const result = await finish(request, started);
  assert.equal(result.copied, 2);
  assert.equal(result.skipped, 2);

  const history = await request("/api/history");
  assert.ok(history.transfers.some(({ progress }) => progress.previewId === preview.previewId));
  const unresolved = await request(`${exportPath}&scope=unresolved`);
  assert.match(unresolved, /"So Close","Alva Jun"/u);
  assert.match(unresolved, /"'=1\+1","Example"/u);
  assert.doesNotMatch(unresolved, /Window to the Courtyard/u);

  const backup = await request(exportPath);
  const restored = await request("/api/preview", { ...upload, csv: backup });
  assert.deepEqual(restored.rows.map(({ track }) => track.title), preview.rows.map(({ track }) => track.title));
  assert.deepEqual(restored.rows.map(({ status }) => status), preview.rows.map(({ status }) => status));
});

test("demo migrates saved songs to a supported library or a named playlist", { timeout: 45_000 }, async (context) => {
  const { origin } = await demoServer(context);
  const request = demoClient(origin);
  await connect(request, ["spotify", "apple", "youtube"]);
  const session = await request("/api/session");
  assert.equal(session.providers.spotify.savedSongsCanRead, true);
  assert.equal(session.providers.apple.savedSongsCanSave, true);
  assert.equal(session.providers.youtube.savedSongsCanSave, false);

  for (const migration of [
    { source: "spotify", direction: "spotify-to-apple", sourceName: "Liked tracks", destination: "library", name: "Liked tracks" },
    { source: "apple", direction: "apple-to-youtube", sourceName: "Library tracks", name: "Liked Songs" },
  ]) {
    const { direction, sourceName, source, destination, name } = migration;
    const { savedSongs } = await request(`/api/playlists?direction=${direction}`);
    assert.deepEqual(savedSongs, { id: "saved-songs", name: sourceName });
    const payload = { playlistId: savedSongs.id, direction };
    if (!destination) await request("/api/preview", { ...payload, savedSongsDestination: "library" }, 400);
    const preview = await request("/api/preview", { ...payload, savedSongsDestination: destination });
    assert.equal(preview.playlist.name, name);
    assert.ok(preview.rows.every(({ track }) => track.id.startsWith(`${source}-`)));
    const review = preview.rows.find(({ status }) => status === "uncertain");
    assert.ok(review?.candidates[0]?.previewUrl);
    const selections = preview.rows.map(({ position, selectedId }) => ({
      position, trackId: position === review.position ? review.candidates[0].id : selectedId,
    }));
    const started = await request("/api/transfer", { previewId: preview.previewId, selections });
    const result = await finish(request, started);
    assert.equal(result.name, name);
    assert.equal(result.copied, selections.filter(({ trackId }) => trackId !== null).length);
    assert.equal(result.failed, 0);
  }
});

test("updates an existing destination once and sends only unresolved tracks to retry", { timeout: 45_000 }, async (context) => {
  const { origin, restart } = await demoServer(context);
  const request = demoClient(origin);
  const direction = "spotify-to-apple";
  await connect(request);
  const { playlists } = await request(`/api/playlists/destinations?direction=${direction}`);
  const destination = playlists.find(({ id }) => id === "studiofavoriter");
  assert.ok(destination);
  const draftRequest = { playlistId: "kvallsskiftet", destinationId: destination.id, direction };
  const preview = await request("/api/preview", draftRequest);
  assert.equal(preview.destination.name, destination.name);
  assert.ok(preview.rows.some(({ alreadyPresent }) => alreadyPresent));
  await request(`/api/preview?previewId=${preview.previewId}`);

  const selections = (draft) => draft.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
  const confirmation = { previewId: preview.previewId, selections: selections(preview) };
  const first = await request("/api/transfer", confirmation);
  const result = await finish(request, first);
  assert.ok(result.alreadyPresent > 0);
  assert.equal(result.destinationName, destination.name);
  assert.equal(result.skipped + result.copied + result.alreadyPresent, preview.rows.length);
  await restart();
  const repeat = await request("/api/preview", draftRequest);
  const repeated = await request("/api/transfer", { previewId: repeat.previewId, selections: selections(repeat) });
  assert.equal(repeated.state, "completed");
  assert.equal(repeated.result.copied, 0);
  assert.equal(repeated.result.alreadyPresent, result.copied + result.alreadyPresent);
  await request("/api/transfer", confirmation);

  const retryRequest = { previewId: preview.previewId };
  const retry = await request("/api/transfer/retry", retryRequest);
  assert.equal((await request("/api/transfer/retry", retryRequest)).previewId, retry.previewId);
  assert.equal(retry.retryOf, preview.previewId);
  assert.equal(retry.destination.id, preview.destination.id);
  assert.ok(retry.rows.length > 0);
  assert.ok(retry.rows.every(({ selectedId, status }) => selectedId === null && status !== "unavailable"));
  const picked = retry.rows.find(({ candidates }) => candidates.some(({ id }) => id.endsWith("-acoustic")));
  assert.ok(picked);
  const retryProgress = await request("/api/transfer", { previewId: retry.previewId, selections: retry.rows.map(({ position }) => ({
    position, trackId: position === picked.position ? picked.candidates.find(({ id }) => id.endsWith("-acoustic")).id : null,
  })) });
  assert.equal((await finish(request, retryProgress)).copied, 1);
  await request("/api/transfer/retry", retryRequest, 409);
});

test("scheduled sync runs without a browser after restart, reviews matches, and skips existing tracks", { timeout: 45_000 }, async (context) => {
  const { origin, restart } = await demoServer(context);
  const request = demoClient(origin);
  const otherBrowser = demoClient(origin);
  await connect(request);
  await connect(otherBrowser);
  const page = await fetch(origin + "/sync", { signal: AbortSignal.timeout(5000) });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Sync playlists/);

  const direction = "spotify-to-apple";
  const choices = await request(`/api/sync?direction=${direction}`);
  assert.ok(choices.sources.some(({ id }) => id === "kvallsskiftet"));
  assert.ok(choices.destinations.some(({ id }) => id === "studiofavoriter"));
  const create = { action: "create", direction, sourceId: "kvallsskiftet", destinationId: "studiofavoriter", intervalHours: 1 };
  const schedule = await request("/api/sync", create, 201);
  assert.equal(schedule.enabled, true);
  assert.equal(schedule.copied, 0);
  assert.equal(schedule.pending, 0);
  assert.ok(schedule.nextRunAt > Date.now());
  await request("/api/sync", create, 409);
  assert.deepEqual((await otherBrowser("/api/sync")).schedules, []);
  await otherBrowser("/api/sync", { action: "run", id: schedule.id }, 404);

  await restart((database) => {
    const db = new DatabaseSync(database);
    db.prepare("UPDATE playlist_syncs SET next_run_at = ? WHERE id = ?").run(Date.now() - 1000, schedule.id);
    db.close();
  });
  let synced;
  for (let attempt = 0; attempt < 30; attempt++) {
    const current = (await request("/api/sync")).schedules[0];
    if (current.lastRunAt) { synced = current; break; }
    await delay(100);
  }
  assert.equal(synced?.copied, 1);
  assert.equal(synced.pending, 2);
  const { previewId } = await request("/api/sync", { action: "review", id: schedule.id });
  const preview = await request(`/api/preview?previewId=${previewId}`);
  assert.equal(preview.destination.id, "studiofavoriter");
  assert.deepEqual(preview.rows.map(({ track }) => track.title), ["So Close", "On the Way Home"]);
  assert.ok(preview.rows.every(({ selectedId }) => selectedId === null));
  const selections = preview.rows.map(({ position, candidates }) => ({ position, trackId: position === 0 ? candidates[0].id : null }));
  const result = await finish(request, await request("/api/transfer", { previewId, selections }));
  assert.equal(result.copied, 1);
  assert.equal((await request("/api/sync")).schedules[0].pending, 0);
  const secondRun = await request("/api/sync", { action: "run", id: schedule.id });
  assert.equal(secondRun.copied, 1);
  assert.equal(secondRun.pending, 0);
  assert.equal((await request("/api/sync", { action: "pause", id: schedule.id })).enabled, false);
  assert.equal((await request("/api/sync", { action: "enable", id: schedule.id })).enabled, true);
  assert.deepEqual(await request("/api/sync", { action: "delete", id: schedule.id }), { deleted: true });
  assert.deepEqual((await request("/api/sync")).schedules, []);
});

test("clearing a sync queue invalidates the open review draft", { timeout: 30_000 }, async (context) => {
  const { origin } = await demoServer(context);
  const request = demoClient(origin);
  await connect(request);
  const schedule = await request("/api/sync", {
    action: "create", direction: "spotify-to-apple", sourceId: "kvallsskiftet", destinationId: "studiofavoriter", intervalHours: 24,
  }, 201);
  await request("/api/sync", { action: "run", id: schedule.id });
  const { previewId } = await request("/api/sync", { action: "review", id: schedule.id });
  assert.equal((await request("/api/sync", { action: "clearQueue", id: schedule.id })).pending, 0);
  await request(`/api/preview?previewId=${previewId}`, undefined, 409);
  assert.equal((await request("/api/sync", { action: "run", id: schedule.id })).pending, 0);
});

test("saved albums require an edition choice and restore results after restart", { timeout: 45_000 }, async (context) => {
  const { origin, restart } = await demoServer(context);
  const request = demoClient(origin);
  await connect(request);
  const page = await fetch(`${origin}/albums`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Transfer saved albums/);
  const otherBrowser = demoClient(origin);
  await connect(otherBrowser);

  for (const [source, target] of [["spotify", "apple"], ["apple", "spotify"]]) {
    const direction = `${source}-to-${target}`;
    const { albums } = await request(`/api/albums?direction=${direction}`);
    assert.deepEqual(albums.map(({ id }) => id), [`${source}-stilla-rum`, `${source}-over-taken`]);
    const { kind, preview, result } = await request("/api/albums", { direction, albumId: albums[0].id });
    assert.equal(kind, "album");
    assert.equal(result, undefined);
    assert.deepEqual(preview.candidates.map(({ title, trackCount }) => [title, trackCount]), [["Quiet Rooms", 2], ["Quiet Rooms (Deluxe)", 3]]);
    const reviewPath = "/api/albums/transfer";
    const statusPath = `${reviewPath}?previewId=${preview.previewId}`;
    await otherBrowser(statusPath, undefined, 409);
    await request(reviewPath, { previewId: preview.previewId }, 400);
    await request(reviewPath, { previewId: preview.previewId, albumId: `${target}-over-taken` }, 400);
    const search = await request(reviewPath, { previewId: preview.previewId, query: "Quiet Rooms Deluxe" });
    assert.equal(search.preview.candidates.length, 1);
    const confirm = { previewId: preview.previewId, albumId: search.preview.candidates[0].id };
    const saved = await request(reviewPath, confirm);
    assert.deepEqual(saved.result, { albumId: `${target}-stilla-rum-deluxe`, state: "saved" });
    await restart();
    assert.deepEqual(await request(statusPath), saved);
    assert.deepEqual(await request(reviewPath, confirm), saved);
    await request(reviewPath, { previewId: preview.previewId, query: "Quiet Rooms" }, 409);
  }
});

test("albums become reviewable playlists on SoundCloud and YouTube Music", async (context) => {
  const { origin } = await demoServer(context);
  const request = demoClient(origin);
  await connect(request, ["spotify", "apple", "soundcloud", "youtube"]);
  await request("/api/albums?direction=soundcloud-to-apple", undefined, 400);

  for (const [source, target] of [["spotify", "soundcloud"], ["apple", "youtube"]]) {
    const direction = `${source}-to-${target}`;
    const { kind, previewId } = await request("/api/albums", { direction, albumId: `${source}-over-taken` });
    assert.equal(kind, "playlist");
    const draft = await request(`/api/preview?previewId=${previewId}`);
    assert.equal(draft.playlist.name, "Above the Rooftops");
    assert.deepEqual(draft.rows.map(({ track }) => track.title), ["Silver Line", "Still Awake"]);
    assert.equal(draft.rows[1].selectedId, null);
    const selections = draft.rows.map(({ position, selectedId, candidates }) => ({ position, trackId: selectedId ?? candidates[0].id }));
    assert.equal((await finish(request, await request("/api/transfer", { previewId, selections }))).copied, 2);
  }
});

test("recent plays and Spotify top tracks use playlist review and CSV export", async (context) => {
  const { origin } = await demoServer(context);
  const request = demoClient(origin);
  await connect(request, ["spotify", "apple", "youtube"]);
  await request("/api/preview", { direction: "youtube-to-apple", playlistId: "recently-played" }, 400);
  await request("/api/preview", { direction: "apple-to-spotify", playlistId: "top-tracks-long" }, 400);
  for (const direction of ["spotify-to-apple", "apple-to-spotify"]) {
    const draft = await request("/api/preview", { direction, playlistId: "recently-played" });
    assert.equal(draft.playlist.name, "Recently played");
    assert.equal(draft.rows[0].track.id, draft.rows[3].track.id);
    const csv = await request(`/api/transfer/export?previewId=${draft.previewId}`);
    assert.match(csv, /After the Rain/u);
    const selections = draft.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
    const result = await finish(request, await request("/api/transfer", { previewId: draft.previewId, selections }));
    assert.equal(result.copied, 4);
  }
  for (const [period, firstTitle] of [["short", "So Close"], ["medium", "Silver Line"], ["long", "Between Two Cities"]]) {
    const draft = await request("/api/preview", { direction: "spotify-to-youtube", playlistId: `top-tracks-${period}` });
    assert.equal(draft.rows[0].track.title, firstTitle);
  }
});
