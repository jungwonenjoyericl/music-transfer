import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/lib/errors";
import { generatePreviewRows } from "../src/lib/preview";
import { copyPlaylist, prepareTransfer } from "../src/lib/transfer";
import type { Track } from "../src/lib/types";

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
      async search(track) {
        assert.notEqual(track.id, unavailable.id, "Unavailable tracks never reach catalog lookup");

        switch (track.id) {
          case echo.id:
            return [appleEcho];
          case valley.id:
            return [appleValley];
          default:
            return [];
        }
      },
    },
  );
}

test("copies only after confirmation, preserving source positions and repeated tracks", async () => {
  const writes: string[] = [];
  const target = {
    async create(name: string) {
      writes.push(`create:${name}`);
      return { id: "new-playlist", url: "https://music.apple.com/playlist/new-playlist" };
    },
    async append(playlistId: string, trackId: string) {
      assert.equal(playlistId, "new-playlist");
      writes.push(trackId);
      if (trackId === appleValley.id) {
        throw new AppError("Apple Music rejected this track", 422);
      }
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

  const result = await copyPlaylist("Source playlist", items, target);
  assert.deepEqual(writes, [
    "create:Source playlist",
    appleAtlas.id,
    appleEcho.id,
    appleValley.id,
    appleAtlas.id,
  ]);
  assert.equal(result.copied, 3);
  assert.equal(result.skipped, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.failures[0]?.position, rows[4]?.position);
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

test("does not create a destination when every source position is skipped", async () => {
  const rows = await preview();
  const selections = rows.map((row) => ({ position: row.position, trackId: null }));
  const items = prepareTransfer(rows, selections);
  let writeAttempts = 0;
  const target = {
    async create() {
      writeAttempts++;
      return { id: "new-playlist" };
    },
    async append() {
      writeAttempts++;
    },
  };

  await assert.rejects(() => copyPlaylist("Source playlist", items, target));
  assert.equal(writeAttempts, 0);
});

test("stops further writes after an Apple Music request with an unconfirmed outcome", async () => {
  const writes: string[] = [];
  const result = await copyPlaylist("Source", [
    { position: 0, trackId: appleAtlas.id },
    { position: 1, trackId: appleValley.id },
    { position: 2, trackId: null },
    { position: 3, trackId: appleAtlas.id },
  ], {
    async create() {
      return { id: "destination" };
    },
    async append(_playlistId, trackId) {
      writes.push(trackId);
      if (trackId === appleValley.id) throw new AppError("Apple Music did not confirm the write.", 502);
    },
  });

  assert.deepEqual(writes, [appleAtlas.id, appleValley.id]);
  assert.deepEqual(result.failures.map(({ position }) => position), [1, 3]);
  assert.equal(result.copied, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 2);
});
