import { AppError } from "./errors";
import { matchTrack } from "./matching";
import type { Track, TrackMatch } from "./types";
import type { PreviewRow, SourceTrack } from "./workflow-types";

export interface LookupTarget {
  byIsrc(isrc: string): Promise<Track[]>;
  search(query: string): Promise<Track[]>;
}

async function lookupMatch(track: Track, target: LookupTarget): Promise<TrackMatch> {
  const byIsrc = track.isrc ? await target.byIsrc(track.isrc) : [];
  const exactMatch = matchTrack(track, byIsrc);
  if (exactMatch.status === "confident") return exactMatch;
  const match = matchTrack(track, [...byIsrc, ...await target.search(`${track.title} ${track.artist}`)]);
  if (match.status !== "missing" || !track.artist.trim()) return match;

  // A broader search can suggest a version, but only the listener can approve it.
  try {
    const fallback = matchTrack(track, await target.search(track.title));
    return fallback.candidates.length > 0 ? { ...fallback, status: "uncertain", selectedId: null } : match;
  } catch (error) {
    if (error instanceof AppError && (error.status === 429 || error.status >= 500)) return match;
    throw error;
  }
}

export async function generatePreviewRows(sources: SourceTrack[], target: LookupTarget): Promise<PreviewRow[]> {
  const rows: PreviewRow[] = [];
  const matches = new Map<string, Promise<TrackMatch>>();
  const batchSize = 4;

  for (let start = 0; start < sources.length; start += batchSize) {
    const batch = sources.slice(start, start + batchSize);
    rows.push(...await Promise.all(batch.map(async ({ track, unavailable }, index): Promise<PreviewRow> => {
      const position = start + index;
      if (unavailable) return { position, track, status: "unavailable", candidates: [], selectedId: null };

      let match = matches.get(track.id);
      if (!match) {
        match = lookupMatch(track, target);
        matches.set(track.id, match);
      }
      return { position, track, ...await match };
    })));
  }

  return rows;
}
