import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/lib/errors";
import { generatePreviewRows } from "../src/lib/preview";
import {
  nextTransferWrite,
  performTransferWrite,
  prepareTransfer,
  rateLimitRetryAt,
  startTransfer,
  transferProgress,
  WriteRejected,
  type TransferJob,
  type TransferTarget,
} from "../src/lib/transfer";
import type { Track } from "../src/lib/types";
import type { PreviewResponse, TransferItem } from "../src/lib/workflow-types";

const atlas: Track = {
  id: "spotify-atlas",
  title: "Atlas",
  artist: "Mira",
  durationMs: 180_000,
  isrc: "SEABC2400001",
};
const echo: Track = {
  id: "spotify-echo",
  title: "Echo",
  artist: "Mira",
  durationMs: 192_000,
};
const unavailable: Track = {
  id: "spotify-unavailable",
  title: "Unavailable track",
  artist: "Mira",
  durationMs: 172_000,
};
const missing: Track = {
  id: "spotify-missing",
  title: "Missing track",
  artist: "Mira",
  durationMs: 167_000,
};
const valley: Track = {
  id: "spotify-valley",
  title: "Valley",
  artist: "Mira",
  durationMs: 120_000,
};

const appleAtlas = { ...atlas, id: "apple-atlas" };
const appleEcho = { ...echo, id: "apple-echo-live", title: "Echo - Live" };
const appleValley = { ...valley, id: "apple-valley" };

async function preview() {
  return generatePreviewRows(
    [
      { track: atlas },
      { track: echo },
      { track: unavailable, unavailable: true },
      { track: missing },
      { track: valley },
      { track: atlas },
    ],
    {
      async byIsrc(isrc) {
        return isrc === atlas.isrc ? [appleAtlas] : [];
      },
      async search(query) {
        assert.ok(!query.includes(unavailable.title), "Unavailable tracks never reach catalog lookup");
        switch (query) {
          case `${echo.title} ${echo.artist}`:
            return [appleEcho];
          case `${valley.title} ${valley.artist}`:
            return [appleValley];
          default:
            return [];
        }
      },
    },
  );
}

function step(job: TransferJob, target: TransferTarget, now?: number) {
  const write = nextTransferWrite(job, now);
  assert.ok(write);
  return performTransferWrite("Source playlist", write, target);
}

function response(rows: PreviewResponse["rows"] = []): PreviewResponse {
  return {
    previewId: "test-preview",
    direction: "spotify-to-apple",
    playlist: { id: "source", name: "Source playlist" },
    rows,
  };
}

test("offers a playable result from the broader search without selecting it", async () => {
  const candidate = { ...missing, id: "alternate", previewUrl: "/previews/alternate.mp3" };
  const queries: string[] = [];
  const [row] = await generatePreviewRows([{ track: missing }], {
    async byIsrc() { return []; },
    async search(query) {
      queries.push(query);
      return query === missing.title ? [candidate] : [];
    },
  });
  assert.deepEqual(queries, [`${missing.title} ${missing.artist}`, missing.title]);
  assert.equal(row.status, "uncertain");
  assert.equal(row.selectedId, null);
  assert.deepEqual(row.candidates, [candidate]);
});
test("copies only after confirmation, preserving source positions and repeated tracks", async () => {
  const calls: string[][] = [];
  const writes: string[] = [];
  const target: TransferTarget = {
    async create(name: string) {
      writes.push(`create:${name}`);
      return { id: "new-playlist", url: "https://music.apple.com/playlist/new-playlist" };
    },
    async append(playlistId, trackIds) {
      assert.equal(playlistId, "new-playlist");
      calls.push(trackIds);
      if (trackIds.includes(appleValley.id)) {
        throw new WriteRejected("Apple Music rejected this track", 422);
      }
      writes.push(...trackIds);
    },
  };

  const rows = await preview();
  assert.deepEqual(rows.map((row) => row.track.id), [
    atlas.id,
    echo.id,
    unavailable.id,
    missing.id,
    valley.id,
    atlas.id,
  ]);
  assert.deepEqual(rows.map((row) => row.status), [
    "confident",
    "uncertain",
    "unavailable",
    "missing",
    "confident",
    "confident",
  ]);
  assert.equal(rows[1]?.selectedId, null);
  assert.deepEqual(writes, []);

  const selections = rows.map((row) => ({
    position: row.position,
    trackId: row.track.id === echo.id ? appleEcho.id : row.selectedId,
  })).reverse();
  const items = prepareTransfer(rows, selections);
  assert.deepEqual(writes, []);

  let job = startTransfer(items);
  assert.deepEqual(writes, []);
  for (let index = 0; index < 6; index++) job = await step(job, target);
  const { state, result } = transferProgress(response(rows), job);
  assert.equal(state, "completed");
  assert.deepEqual(calls, [
    [appleAtlas.id, appleEcho.id, appleValley.id, appleAtlas.id],
    [appleAtlas.id], [appleEcho.id], [appleValley.id], [appleAtlas.id],
  ]);
  assert.deepEqual(writes, [
    "create:Source playlist",
    appleAtlas.id,
    appleEcho.id,
    appleAtlas.id,
  ]);
  assert.equal(result.copied, 3);
  assert.equal(result.skipped, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.failures[0]?.position, rows[4]?.position);
  assert.equal(result.failures[0]?.title, valley.title);
  assert.ok(result.failures[0]?.message);
  assert.equal(result.url, "https://music.apple.com/playlist/new-playlist");
});

test("requires every source position exactly once and accepts only its own preview candidates", async () => {
  const rows = await preview();
  const selections = rows.map((row) => ({ position: row.position, trackId: row.selectedId }));
  const [first, second, ...rest] = selections;
  assert.ok(first && second);

  assert.throws(() => prepareTransfer(rows, null));
  assert.throws(() => prepareTransfer(rows, selections.slice(1)));
  assert.throws(() => prepareTransfer(rows, [first, first, ...rest]));
  assert.throws(() => prepareTransfer(rows, [{ ...first, position: 100 }, second, ...rest]));
  assert.throws(() => prepareTransfer(rows, [{ ...first, trackId: "forged" }, second, ...rest]));
  assert.throws(() => prepareTransfer(rows, [first, { ...second, trackId: appleAtlas.id }, ...rest]));
});

test("refuses to start when every source position is skipped", async () => {
  const rows = await preview();
  const selections = rows.map((row) => ({ position: row.position, trackId: null }));
  const items = prepareTransfer(rows, selections);
  assert.throws(() => startTransfer(items), /Select at least one track/);
});

test("batches a long playlist in order and preserves repetitions across batch boundaries", async () => {
  const items = Array.from({ length: 113 }, (_, position) => ({
    position, trackId: position % 2 === 0 ? appleAtlas.id : appleValley.id,
  }));
  const batches: string[][] = [];
  let creations = 0;
  const target: TransferTarget = {
    async create() {
      creations++;
      return { id: "destination" };
    },
    async append(id, trackIds) {
      assert.equal(id, "destination");
      batches.push(trackIds);
    },
  };
  let job = startTransfer(items);
  for (let index = 0; index < 4; index++) job = await step(job, target);
  assert.equal(creations, 1);
  assert.deepEqual(batches.map(({ length }) => length), [50, 50, 13]);
  assert.deepEqual(batches.flat(), items.map(({ trackId }) => trackId));
  assert.equal(transferProgress(response(), job).result.copied, 113);
  assert.equal(nextTransferWrite(job), undefined);
});

const longPlaylist: TransferItem[] = Array.from({ length: 105 }, (_, position) => ({ position, trackId: appleAtlas.id }));

test("pauses a rate-limited write and resumes the same batch in the same playlist", async () => {
  const headers = { "Retry-After": "9" };
  const retryAt = rateLimitRetryAt(new Response(null, { headers }), 1000);
  const calls: string[] = [];
  const target: TransferTarget = {
    async create() {
      calls.push("create");
      return { id: "destination" };
    },
    async append(id, tracks) {
      calls.push(`${id}:${tracks.length}`);
      if (calls.length === 2) throw new WriteRejected("Rate limit", 429, retryAt);
    },
  };
  const created = await step(startTransfer(longPlaylist), target, 1000);
  const paused = await step(created, target, 1000);
  assert.equal(paused.state.status, "paused");
  assert.equal(retryAt, 10_000);
  assert.equal(nextTransferWrite(paused, retryAt - 1), undefined);
  const resumed = await step(paused, target, retryAt);
  assert.deepEqual(calls, ["create", "destination:50", "destination:50"]);
  assert.equal(transferProgress(response(), resumed).result.copied, 50);
});

test("stops after an unconfirmed batch or a restart during its write", async () => {
  const target: TransferTarget = {
    async create() {
      return { id: "destination" };
    },
    async append() {
      throw new AppError("Apple Music did not confirm the write.", 502);
    },
  };
  const created = await step(startTransfer(longPlaylist), target);
  const writing = nextTransferWrite(created, 1000);
  assert.ok(writing);
  const interrupted = await performTransferWrite("Source playlist", writing, target);
  const fromResponse = transferProgress(response(), interrupted);
  const afterRestart = transferProgress(response(), writing, writing.state.expiresAt);
  assert.deepEqual(afterRestart, fromResponse);
  assert.equal(fromResponse.state, "interrupted");
  assert.equal(fromResponse.result.unconfirmed, 50);
  assert.equal(fromResponse.result.remaining, 55);
  assert.equal(fromResponse.result.failed, 0);
  assert.equal(nextTransferWrite(writing, writing.state.expiresAt), undefined);
  assert.equal(nextTransferWrite(interrupted), undefined);
});
