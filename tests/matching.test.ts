import assert from "node:assert/strict";
import { test } from "node:test";
import { matchTrack } from "../src/lib/matching";
import type { Track } from "../src/lib/types";

const source: Track = {
  id: "original",
  title: "Moln över havet",
  artist: "Vägljus",
  durationMs: 205_000,
};

function track(id: string, attributes: Partial<Track> = {}): Track {
  return { ...source, ...attributes, id };
}

test("prefers an equivalent ISRC over a stronger metadata match", () => {
  const original = { ...source, isrc: "SE-ABC-24-00001" };
  const titleMatch = track("title");
  const isrcMatch = track("isrc", {
    title: "Moln över havet (Live)",
    artist: "Vägljus feat. Nattflykt",
    durationMs: 223_000,
    isrc: "seabc2400001",
  });

  assert.deepEqual(matchTrack(original, [titleMatch, isrcMatch]), {
    status: "confident",
    candidates: [isrcMatch, titleMatch],
    selectedId: "isrc",
  });
});

test("selects the sole clean metadata match without an ISRC", () => {
  const original = { ...source, title: "Moln över havet (feat. Nattflykt)" };
  const best = track("best", {
    title: "MOLN OVER HAVET!",
    artist: "VAGLJUS",
    durationMs: 206_000,
  });
  const longer = track("longer", { durationMs: 216_000 });

  assert.deepEqual(matchTrack(original, [longer, best]), {
    status: "confident",
    candidates: [best, longer],
    selectedId: "best",
  });
});

test("offers live, remix and cover results for a manual choice", () => {
  const live = track("live", { title: "Moln över havet – Live i Göteborg" });
  const remix = track("remix", { title: "Moln över havet (Nattflykt Remix)" });
  const cover = track("cover", { artist: "Havsbandet", title: "Moln över havet [Cover]" });

  assert.deepEqual(matchTrack(source, [live, remix, cover]), {
    status: "uncertain",
    candidates: [live, remix, cover],
    selectedId: null,
  });
});

test("keeps a version identified only in the album name out of automatic selection", () => {
  const live = track("live", { album: "Live i Göteborg" });

  assert.deepEqual(matchTrack(source, [live]), {
    status: "uncertain",
    candidates: [live],
    selectedId: null,
  });
});

test("keeps an explicit live version manual even with a trailing year", () => {
  const original = { ...source, title: "Moln över havet - Live - 2015" };
  const live = track("live", { title: original.title });

  assert.equal(matchTrack(original, [live]).status, "uncertain");
});

test("chooses a clean studio result when it is offered alongside a remix", () => {
  const studio = track("studio", { durationMs: 205_900 });
  const remix = track("remix", { title: "Moln över havet (Nattflykt Remix)" });

  assert.equal(matchTrack(source, [remix, studio]).selectedId, "studio");
});

test("requires a manual choice for multiple strong metadata matches", () => {
  const first = track("first", { durationMs: 205_010 });
  const second = track("second", { durationMs: 204_980 });

  assert.deepEqual(matchTrack(source, [second, first]), {
    status: "uncertain",
    candidates: [first, second],
    selectedId: null,
  });
});

test("requires a manual choice when the known ISRCs differ", () => {
  const original = { ...source, isrc: "SEABC2400001" };
  const differentRecording = track("different", { isrc: "SEABC2400002" });
  const result = matchTrack(original, [differentRecording]);

  assert.equal(result.status, "uncertain");
  assert.equal(result.selectedId, null);
});

test("requires a manual choice without usable duration or with a different artist", () => {
  const noDuration = track("no-duration", { durationMs: null });
  const sameTitle = track("different-artist", { artist: "Havsbandet" });

  assert.equal(matchTrack(source, [noDuration]).status, "uncertain");
  assert.equal(matchTrack(source, [sameTitle]).status, "uncertain");
});

test("does not offer unrelated catalog results", () => {
  const unrelated = track("unrelated", { title: "Solen över havet" });

  assert.deepEqual(matchTrack(source, [unrelated]), {
    status: "missing",
    candidates: [],
    selectedId: null,
  });
});

test("ranks a close title from the same artist below a recognized version and leaves both unselected", () => {
  const close = track("close", {
    title: "Moln över havet igen (Akustisk)",
    previewUrl: "/previews/close.mp3",
  });
  const unrelated = { ...close, id: "another-artist", artist: "Havsbandet" };
  const live = track("live", { title: "Moln över havet (Live)", durationMs: 223_000 });

  assert.deepEqual(matchTrack(source, [close, unrelated, live]), {
    status: "uncertain",
    candidates: [live, close],
    selectedId: null,
  });
});
test("counts repeated candidate IDs as one option without changing the candidate list", () => {
  const best = track("best");
  const candidates = Object.freeze([best, best]);

  assert.deepEqual(matchTrack(source, candidates), {
    status: "confident",
    candidates: [best],
    selectedId: "best",
  });
  assert.equal(candidates.length, 2);
});

test("offers an unbracketed live version without selecting it", () => {
  const source: Track = { id: "original", title: "Atlas", artist: "Mira", durationMs: 180_000 };
  const alternate = { ...source, id: "live", title: "Atlas Live at Vega" };
  assert.deepEqual(matchTrack(source, [alternate]), {
    status: "uncertain",
    selectedId: null,
    candidates: [alternate],
  });
});
