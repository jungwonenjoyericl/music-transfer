import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    async restart() {
      await stopServer();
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
    const value = await response.json();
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
    const suggested = rows.find((row) => row.track.title === "Där vi väntar");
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
    assert.deepEqual(partialResult.failures.map(({ title }) => title), ["Blå timmen", "Blå timmen"]);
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

        const suggested = rows.find(({ track }) => track.title === "Där vi väntar");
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
