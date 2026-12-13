import type { Track } from "./types";
import type { SourceTrack } from "./workflow-types";

export const trackCsvMaxBytes = 2 * 1024 * 1024;
const maxTracks = 10_000;
const maxTextLength = 1_000;
const exportColumns = ["title", "artist", "duration_ms", "isrc", "album", "musictransfer_status"];
const spreadsheetFormula = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/u;
const delimiters = [",", ";", "\t"] as const;
type Delimiter = typeof delimiters[number];

export interface TrackCsvRow {
  track: Track;
  status?: string;
}

export class TrackCsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrackCsvError";
  }
}

function detectDelimiter(text: string): Delimiter {
  const counts = new Map<Delimiter, number>(delimiters.map((delimiter) => [delimiter, 0]));
  let quoted = false;
  for (const character of text) {
    if (character === '"') quoted = !quoted;
    if (quoted) continue;
    if (character === "\r" || character === "\n") break;
    const count = counts.get(character as Delimiter);
    if (count !== undefined) counts.set(character as Delimiter, count + 1);
  }
  return delimiters.reduce((mostUsed, delimiter) => (
    (counts.get(delimiter) ?? 0) > (counts.get(mostUsed) ?? 0) ? delimiter : mostUsed
  ));
}

function* readRecords(text: string, delimiter: Delimiter) {
  let fields: string[] = [];
  let field = "";
  let state: "start" | "plain" | "quoted" | "closed" = "start";
  let line = 1;
  let recordLine = 1;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const newline = character === "\r" || character === "\n";
    const crlf = character === "\r" && text[index + 1] === "\n";
    if (state === "quoted") {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else state = "closed";
      } else {
        field += crlf ? "\r\n" : character;
        if (newline) line += 1;
        if (crlf) index += 1;
      }
      continue;
    }

    if (newline || character === delimiter) {
      fields.push(field);
      field = "";
      state = "start";
      if (newline) {
        yield { fields, line: recordLine };
        fields = [];
        line += 1;
        recordLine = line;
        if (crlf) index += 1;
      }
      continue;
    }

    if (state === "start" && character === '"') {
      state = "quoted";
      continue;
    }
    if (state === "closed" || character === '"') {
      throw new TrackCsvError(`Check the quotation marks on row ${line} of the CSV file.`);
    }
    field += character;
    state = "plain";
  }

  if (state === "quoted") throw new TrackCsvError(`A closing quotation mark is missing after row ${recordLine} of the CSV file.`);
  if (state !== "start" || fields.length > 0) yield { fields: [...fields, field], line: recordLine };
}

function normalizeColumn(name: string) {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function formulaLike(value: string) {
  return spreadsheetFormula.test(value.replace(/^'+/u, ""));
}

export function parseTrackCsv(csv: string): SourceTrack[] {
  if (csv.length > trackCsvMaxBytes || new TextEncoder().encode(csv).length > trackCsvMaxBytes) {
    throw new TrackCsvError("The CSV file must be 2 MB or smaller.");
  }
  const text = csv.replace(/^\uFEFF/u, "");
  const records = readRecords(text, detectDelimiter(text.trimStart()));
  let header = records.next();
  while (!header.done && header.value.fields.every((value) => !value.trim())) header = records.next();
  if (header.done) throw new TrackCsvError("The CSV file is empty.");

  const columns = header.value.fields.map(normalizeColumn);
  const indexOf = (...names: string[]) => columns.findIndex((column) => names.includes(column));
  const titleIndex = indexOf("title", "track", "tracktitle", "trackname", "song", "songtitle", "songname", "titel", "låttitel", "låt");
  const artistIndex = indexOf("artist", "artists", "artistname", "artistnames", "artistnamn");
  const durationIndex = indexOf("durationms", "lengthms", "speltidms");
  const isrcIndex = indexOf("isrc");
  const albumIndex = indexOf("album", "albumname", "albumtitle");
  const ownExport = exportColumns.map(normalizeColumn).every((column, index) => column === columns[index]);
  if (titleIndex < 0 || artistIndex < 0) {
    throw new TrackCsvError("The CSV file needs title and artist columns. Use title and artist as headers.");
  }

  const tracks: SourceTrack[] = [];
  for (const { fields, line } of records) {
    if (fields.every((value) => !value.trim())) continue;
    if (fields.slice(columns.length).some((value) => value.trim())) {
      throw new TrackCsvError(`Row ${line} has more values than the CSV header has columns.`);
    }
    if (tracks.length === maxTracks) throw new TrackCsvError("The CSV file can contain up to 10,000 tracks.");

    function cell(index: number) {
      const value = fields[index] ?? "";
      if (!ownExport) return value.trim();
      return value.startsWith("'") && formulaLike(value) ? value.slice(1) : value;
    }

    const title = cell(titleIndex);
    const artist = cell(artistIndex);
    const album = cell(albumIndex);
    if (!title.trim()) throw new TrackCsvError(`The track title is missing on row ${line}.`);
    if ([title, artist, album].some((value) => value.length > maxTextLength)) {
      throw new TrackCsvError(`Row ${line} contains a field longer than 1,000 characters.`);
    }

    const duration = cell(durationIndex).trim();
    const durationMs = duration ? Number(duration) : null;
    if (durationMs !== null && (!/^\d+$/u.test(duration) || !Number.isSafeInteger(durationMs))) {
      throw new TrackCsvError(`Enter the duration in whole milliseconds on row ${line}.`);
    }

    const isrc = cell(isrcIndex).replace(/[-\s]/gu, "").toUpperCase();
    if (isrc && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(isrc)) {
      throw new TrackCsvError(`The ISRC is invalid on row ${line}.`);
    }

    tracks.push({ track: {
      id: `csv-${tracks.length + 1}`,
      title,
      artist,
      durationMs: durationMs || null,
      ...(album ? { album } : {}),
      ...(isrc ? { isrc } : {}),
    } });
  }

  if (tracks.length === 0) throw new TrackCsvError("The CSV file contains no tracks.");
  return tracks;
}

function csvCell(value: string) {
  const safeValue = formulaLike(value) ? `'${value}` : value;
  return `"${safeValue.replace(/"/gu, '""')}"`;
}

export function serializeTrackCsv(rows: readonly TrackCsvRow[]): string {
  const tracks = rows.map(({ track, status }) => [
    track.title,
    track.artist,
    track.durationMs?.toString() ?? "",
    track.isrc ?? "",
    track.album ?? "",
    status ?? "",
  ].map(csvCell).join(","));
  return `\uFEFF${[exportColumns.join(","), ...tracks].join("\r\n")}\r\n`;
}
