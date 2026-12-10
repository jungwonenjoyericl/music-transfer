import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

async function availablePort() {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve, reject) => {
    listener.close((error) => error ? reject(error) : resolve());
  });
  return port;
}

async function startServer(context, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), "musictransfer-artist-demo-"));
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  let stopServer;
  context.after(async () => {
    await stopServer?.();
    await rm(directory, { recursive: true, force: true });
  });

  async function boot() {
    const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
      env: {
        ...process.env,
        APP_ORIGIN: origin,
        MUSIC_TRANSFER_MODE: "demo",
        MUSIC_TRANSFER_DB_PATH: join(directory, "transfer.sqlite"),
        NEXT_TELEMETRY_DISABLED: "1",
        ...overrides,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    for (const stream of [next.stdout, next.stderr]) stream.on("data", (chunk) => { log += chunk; });
    const exited = once(next, "exit");
    stopServer = async () => {
      if (next.exitCode !== null || next.signalCode !== null) return;
      next.kill("SIGTERM");
      await exited;
    };
    for (let attempt = 0; attempt < 75; attempt++) {
      if (next.exitCode !== null || next.signalCode !== null) break;
      const response = await fetch(origin, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
      if (response?.ok) {
        await response.body?.cancel();
        return;
      }
      await delay(100);
    }
    throw new Error(`The production server did not start.\n${log}`);
  }
  await boot();

  return {
    origin,
    async restart() {
      await stopServer();
      await boot();
    },
  };
}

function browser(origin) {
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
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";", 1)[0];
      const equals = pair.indexOf("=");
      cookies.set(pair.slice(0, equals), pair.slice(equals + 1));
    }
    const raw = await response.text();
    const acceptable = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
    assert.ok(acceptable.includes(response.status), `${path}: ${response.status} ${raw.slice(0, 300)}`);
    if (response.status === 307) return new URL(response.headers.get("Location"), origin);
    return JSON.parse(raw);
  };
}

const previewPath = "/api/artists/preview";
const transferPath = "/api/artists/transfer";
const searchPath = "/api/artists/search";
const statusPath = (previewId) => `${transferPath}?previewId=${encodeURIComponent(previewId)}`;

async function connect(request, ...providers) {
  for (const provider of providers) await request("/api/session", { provider });
}

function artistRow(rows, name) {
  const row = rows.find(({ artist }) => artist.name === name);
  assert.ok(row, `Missing demo artist ${name}`);
  return row;
}

function selectionsFor(rows, chosen) {
  return rows.map(({ position }) => ({ position, artistId: chosen.get(position) ?? null }));
}

function outcomeFor(progress, row) {
  assert.ok(progress.rows.some(({ position }) => position === row.position));
  return progress.rows.find(({ position }) => position === row.position).outcome;
}

async function finish(request, progress) {
  for (let step = 0; step < 20 && progress.state === "pending"; step++) {
    progress = await request(transferPath, { previewId: progress.previewId });
  }
  assert.equal(progress.state, "completed");
  return progress;
}

test("artist demo previews, verifies choices, keeps existing follows and survives a restart", { timeout: 45_000 }, async (context) => {
  const { origin, restart } = await startServer(context);
  const request = browser(origin);
  const direction = "spotify-to-soundcloud";
  await request(previewPath, { direction }, 401);
  await connect(request, "spotify");
  await request(previewPath, { direction }, 401);
  await connect(request, "soundcloud");
  const { previewId, rows } = await request(previewPath, { direction });
  const alva = artistRow(rows, "Alva Jun");
  const signe = artistRow(rows, "Signe Väst");
  const linnea = artistRow(rows, "Linnea Hav");
  const mira = artistRow(rows, "Mira Norr");
  const stenbron = artistRow(rows, "Stenbron");
  assert.equal(signe.status, "review");
  assert.equal(signe.selectedId, null);
  assert.ok(signe.candidates.length >= 2);
  assert.equal(linnea.status, "missing");
  assert.deepEqual(linnea.candidates, []);
  assert.ok(alva.candidates.length > 0);
  assert.ok(stenbron.candidates.length > 0);

  await request(statusPath(previewId), undefined, [404, 409]);
  await request(transferPath, { previewId }, [404, 409]);
  await request(`/api/transfer?previewId=${previewId}`, undefined, 409);
  const playlist = await request("/api/preview", { playlistId: "kvallsskiftet", direction });
  await request(statusPath(playlist.previewId), undefined, 409);

  const otherBrowser = browser(origin);
  await connect(otherBrowser, "spotify", "soundcloud");
  await otherBrowser(previewPath, { direction });
  await otherBrowser(statusPath(previewId), undefined, 409);
  await otherBrowser(searchPath, { previewId, position: signe.position, query: "Signe Väst" }, 409);

  // The target ID exists in this preview, but belongs to another review row.
  const invalid = selectionsFor(rows, new Map([[linnea.position, alva.candidates[0].id]]));
  await request(transferPath, { previewId, selections: invalid }, 400);

  const { candidates } = await request(searchPath, { previewId, position: signe.position, query: "Signe Väst" });
  assert.ok(candidates.length >= 2);
  const manual = await request(searchPath, { previewId, position: linnea.position, query: "Linnea Hav Musik" });
  assert.deepEqual(manual.candidates.map(({ name }) => name), ["Linnea Hav Musik"]);
  const anotherPreview = await request(previewPath, { direction });
  await request(transferPath, {
    previewId: anotherPreview.previewId,
    selections: selectionsFor(anotherPreview.rows, new Map([[linnea.position, manual.candidates[0].id]])),
  }, 400);

  const chosen = new Map([
    [alva.position, alva.candidates[0].id],
    [signe.position, candidates[0].id],
    [linnea.position, manual.candidates[0].id],
    [stenbron.position, stenbron.candidates[0].id],
  ]);
  if (mira.status !== "following" && mira.candidates.length > 0) {
    chosen.set(mira.position, mira.candidates[0].id);
  }
  const selections = selectionsFor(rows, chosen);
  const confirmation = { previewId, selections };
  const confirmed = await request(transferPath, confirmation);
  assert.equal(confirmed.direction, direction);
  assert.equal(confirmed.state, "pending");
  assert.equal(outcomeFor(confirmed, alva), "pending");
  assert.equal(outcomeFor(confirmed, linnea), "pending");
  assert.equal(outcomeFor(confirmed, mira), "already-followed");

  const checkpoint = await request(transferPath, { previewId });
  assert.equal(checkpoint.state, "pending");
  assert.ok(checkpoint.rows.some(({ outcome }) => outcome === "followed"));
  await restart();
  assert.deepEqual(await request(statusPath(previewId)), checkpoint);
  await request(searchPath, { previewId, position: signe.position, query: "Signe Väst" }, 409);

  const result = await finish(request, checkpoint);
  assert.equal(outcomeFor(result, alva), "followed");
  assert.equal(outcomeFor(result, signe), "followed");
  assert.equal(outcomeFor(result, stenbron), "failed");
  assert.equal(outcomeFor(result, linnea), "followed");
  assert.equal(outcomeFor(result, mira), "already-followed");
  assert.deepEqual(await request(statusPath(previewId)), result);
  assert.deepEqual(await request(transferPath, confirmation), result);
  const changed = selectionsFor(rows, new Map([[alva.position, alva.candidates[0].id]]));
  await request(transferPath, { previewId, selections: changed }, 409);
});

test("artist demo supports nine directions and reports Apple Music's asynchronous acceptance", { timeout: 45_000 }, async (context) => {
  const { origin } = await startServer(context);
  const sources = ["spotify", "soundcloud", "youtube"];
  const targets = ["spotify", "apple", "soundcloud", "youtube"];
  const request = browser(origin);
  await connect(request, ...targets);

  for (const source of sources) {
    for (const target of targets) {
      if (source === target) continue;
      const direction = `${source}-to-${target}`;
      await context.test(direction, async () => {
        const { previewId, rows, direction: receivedDirection } = await request(previewPath, { direction });
        assert.equal(receivedDirection, direction);
        const alva = artistRow(rows, "Alva Jun");
        assert.ok(alva.candidates.length > 0);
        if (source !== "spotify" || target === "soundcloud" || target === "youtube") {
          assert.equal(alva.selectedId, null);
        }
        const selections = selectionsFor(rows, new Map([[alva.position, alva.candidates[0].id]]));
        const result = await finish(request, await request(transferPath, { previewId, selections }));
        assert.equal(outcomeFor(result, alva), target === "apple" ? "requested" : "followed");
        assert.equal(outcomeFor(result, artistRow(rows, "Linnea Hav")), "skipped");
        assert.equal(result.rows.filter(({ outcome }) => outcome === "followed" || outcome === "requested").length, 1);
      });
    }
  }

  for (const target of sources) {
    const error = await request(previewPath, { direction: `apple-to-${target}` }, [400, 422]);
    assert.match(error.error, /Apple Music/);
  }
});

test("live API identifies Apple Music as a destination for followed artists", { timeout: 45_000 }, async (context) => {
  const { origin } = await startServer(context, {
    MUSIC_TRANSFER_MODE: "live",
    SPOTIFY_CLIENT_ID: "test-spotify-client",
    SPOTIFY_CLIENT_SECRET: "test-spotify-secret",
    APPLE_MUSIC_TEAM_ID: "test-team",
    APPLE_MUSIC_KEY_ID: "test-key",
    APPLE_MUSIC_PRIVATE_KEY: "test-placeholder-key",
  });
  const request = browser(origin);
  const status = await request("/api/session");
  assert.equal(status.demo, false);

  const error = await request(previewPath, { direction: "apple-to-spotify" }, [400, 422]);
  assert.match(error.error, /Apple Music/);
  await request(previewPath, { direction: "spotify-to-apple" }, 401);
});

test("live OAuth uses the chosen artist direction and returns to artist review", { timeout: 45_000 }, async (context) => {
  const { origin } = await startServer(context, {
    MUSIC_TRANSFER_MODE: "live",
    SPOTIFY_CLIENT_ID: "test-spotify-client",
    SPOTIFY_CLIENT_SECRET: "test-spotify-secret",
    APPLE_MUSIC_TEAM_ID: "test-team",
    APPLE_MUSIC_KEY_ID: "test-key",
    APPLE_MUSIC_PRIVATE_KEY: "test-placeholder-key",
    SOUNDCLOUD_CLIENT_ID: "test-soundcloud-client",
    SOUNDCLOUD_CLIENT_SECRET: "test-soundcloud-secret",
    YOUTUBE_CLIENT_ID: "test-youtube-client",
    YOUTUBE_CLIENT_SECRET: "test-youtube-secret",
  });
  const request = browser(origin);

  for (const [provider, direction, host, includedScope, excludedScope] of [
    ["spotify", "spotify-to-apple", "accounts.spotify.com", "user-follow-read", "user-follow-modify"],
    ["spotify", "soundcloud-to-spotify", "accounts.spotify.com", "user-follow-modify"],
    ["soundcloud", "soundcloud-to-spotify", "secure.soundcloud.com"],
    ["youtube", "youtube-to-apple", "accounts.google.com", "https://www.googleapis.com/auth/youtube.readonly"],
  ]) {
    const authorize = await request(`/api/${provider}/connect?direction=${direction}&intent=artists`, undefined, 307);
    assert.equal(authorize.hostname, host);
    assert.equal(authorize.searchParams.get("redirect_uri"), `${origin}/api/${provider}/callback`);
    const state = authorize.searchParams.get("state");
    assert.ok(state);
    const scopes = authorize.searchParams.get("scope")?.split(" ") ?? [];
    if (includedScope) assert.ok(scopes.includes(includedScope));
    if (excludedScope) assert.ok(!scopes.includes(excludedScope));
    const parameters = new URLSearchParams({ state, error: "access_denied" });
    const denied = await request(`/api/${provider}/callback?${parameters}`, undefined, 307);
    assert.equal(denied.origin, origin);
    assert.equal(denied.pathname, "/artists");
    assert.equal(denied.searchParams.get(provider), "denied");
    assert.equal(denied.searchParams.get("direction"), direction);
  }
});
