import assert from "node:assert/strict";
import test from "node:test";
import { parseTrackCsv, serializeTrackCsv, trackCsvMaxBytes, TrackCsvError } from "../src/lib/track-csv";
import type { Track } from "../src/lib/types";

test("CSV export and import preserve track ordering, repeated tracks, quotes and multiline metadata", () => {
  const first: Track = {
    id: "track-a", title: 'Hej, "Sverige"', artist: "Åsa & Örjan", durationMs: 120_500,
    album: "Första raden\r\nAndra raden", isrc: "SEABC2300001",
  };
  const second: Track = { id: "track-b", title: "A cappella", artist: "", durationMs: null };
  const csv = serializeTrackCsv([
    { track: first }, { track: second, status: "Saknas" }, { track: first },
  ]);
  assert.ok(csv.startsWith("\ufefftitle,artist,duration_ms,isrc,album,musictransfer_status\r\n"));
  assert.ok(csv.includes('"Hej, ""Sverige"""'));
  assert.ok(csv.includes('"Saknas"'));
  assert.deepEqual(parseTrackCsv(csv), [first, second, first].map((track, index) => ({
    track: { ...track, id: `csv-${index + 1}` },
  })));
});

test("CSV imports handle delimiters, reordered third-party headings and files with blank lines", () => {
  assert.deepEqual(parseTrackCsv('\ufeff\r\nSpotify URI;Artist Name(s);Track Name;ISRC;Duration (ms);Album Name\r\n;Robyn;"A; B";se-abc-23-00001;169000;Robyn\r\n'), [{
    track: { id: "csv-1", title: "A; B", artist: "Robyn", durationMs: 169_000, isrc: "SEABC2300001", album: "Robyn" },
  }]);
  assert.deepEqual(parseTrackCsv('Artist\tLåttitel\rMagnus\t"Svän, sommar"'), [{
    track: { id: "csv-1", title: "Svän, sommar", artist: "Magnus", durationMs: null },
  }]);
});

test("CSV downloads escape spreadsheet formulas while retaining lyrics beginning with an apostrophe", () => {
  const titles = ['=HYPERLINK("bad")', "  +123", "\tChord", "＠name", "'=1+2", "'90s", "-minus"];
  const csv = serializeTrackCsv(titles.map((title) => ({ track: { id: title, title, artist: "Artist", durationMs: null } })));
  for (const cell of ['"\'=HYPERLINK(""bad"")"', '"\'  +123"', '"\'\tChord"', '"\'＠name"', '"\'\'=1+2"', '"\'-minus"']) {
    assert.ok(csv.includes(cell), `Missing protected cell ${cell}`);
  }
  assert.deepEqual(parseTrackCsv(csv).map(({ track }) => track.title), titles);
  assert.equal(parseTrackCsv("title,artist\n'=1+2,X")[0].track.title, "'=1+2");
});

test("CSV imports reject unrecognized headings, malformed rows and excessive files", () => {
  const examples = [
    ["title,artist", /no tracks/u],
    ["song,album\nTrack,Album", /title and artist/u],
    ['title,artist\n"Misslyckad,Artist', /quotation mark.*row 2/u],
    ['title,artist\n"Låt"suffix,Artist', /quotation marks.*row 2/u],
    ["title,artist\nLåt,Artist,Album", /Row 2 has more values/u],
    ["title,artist\n,Artist", /The track title is missing on row 2/u],
    ["title,artist,duration_ms\nLåt,Artist,1e3", /milliseconds.*row 2/u],
    ["title,artist,isrc\nLåt,Artist,wrong", /ISRC.*row 2/u],
    ["title,artist\n" + "ä".repeat(trackCsvMaxBytes / 2), /2 MB/u],
  ] as const;
  for (const [csv, message] of examples) {
    assert.throws(() => parseTrackCsv(csv), { name: TrackCsvError.name, message });
  }
});
