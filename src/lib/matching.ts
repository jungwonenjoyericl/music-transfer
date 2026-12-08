import type { Track, TrackMatch } from "./types";

const durationToleranceMs = 2_500;
const versionLabel = /\b(?:live|remix(?:ed|es)?|cover|karaoke|tribute|acoustic|akustisk|konsertversion|instrumental|demo|radio edit|extended mix|club mix|sped up|slowed(?: down)?|remaster(?:ed)?|re[ -]?record(?:ed|ing)?)\b/iu;
const titleQualifier = /(?:\(([^()]*)\)|\[([^[\]]*)\]|\s[-–—]\s(.+))/gu;
const versionSuffix = /(?:\(([^()]*)\)|\[([^[\]]*)\]|\s[-–—]\s((?:(?!\s[-–—]\s).)+))\s*$/u;
const featuredArtist = /^(?:feat\.?|featuring|ft\.?)\s/iu;
const unbracketedVersion = /\s+(?:live (?:at|from|in|on)\s+.+|remix|cover version)\s*$/iu;

export function normalizeText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .toLowerCase()
    .replace(/['’ʼ]/gu, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

function normalizeIsrc(isrc?: string): string | undefined {
  return isrc?.replace(/[-\s]/gu, "").toUpperCase() || undefined;
}

function titleMetadata(title: string): { key: string; version: boolean } {
  let base = title;
  let version =
    unbracketedVersion.test(title.trim()) ||
    [...title.matchAll(titleQualifier)].some((match) => {
      const qualifier = (match[1] ?? match[2] ?? match[3] ?? "").trim();
      return !featuredArtist.test(qualifier) && versionLabel.test(qualifier);
    });
  let suffix = versionSuffix.exec(base);

  while (suffix) {
    const qualifier = (suffix[1] ?? suffix[2] ?? suffix[3] ?? "").trim();
    const featuring = featuredArtist.test(qualifier);
    const describesVersion = !featuring && versionLabel.test(qualifier);

    if (!describesVersion && !featuring) break;

    version ||= describesVersion;
    base = base.slice(0, suffix.index).trimEnd();
    suffix = versionSuffix.exec(base);
  }

  const plainVersion = unbracketedVersion.exec(base);
  if (plainVersion) {
    version = true;
    base = base.slice(0, plainVersion.index);
  }

  return { key: normalizeText(base), version };
}

function describeTrack(track: Track) {
  const title = titleMetadata(track.title);
  const album = track.album ?? "";
  const alternativeAlbum =
    titleMetadata(album).version || /^(?:live\b|(?:a )?tribute to\b|karaoke\b)/iu.test(album);

  return {
    titleKey: title.key,
    artistKey: normalizeText(track.artist),
    version: title.version || alternativeAlbum,
    isrc: normalizeIsrc(track.isrc),
  };
}

function durationDifference(source: Track, candidate: Track): number {
  if (
    source.durationMs === null ||
    candidate.durationMs === null ||
    !Number.isFinite(source.durationMs) ||
    !Number.isFinite(candidate.durationMs) ||
    source.durationMs <= 0 ||
    candidate.durationMs <= 0
  ) {
    return Infinity;
  }

  return Math.abs(source.durationMs - candidate.durationMs);
}

function titleOverlap(left: string, right: string): number {
  const first = new Set(left.split(" ").filter(Boolean));
  const second = new Set(right.split(" ").filter(Boolean));
  const shared = [...first].filter((word) => second.has(word)).length;
  return shared >= 3 ? shared / Math.max(first.size, second.size) : 0;
}

interface RankedCandidate {
  track: Track;
  isrcMatch: boolean;
  confident: boolean;
  sameTitle: boolean;
  sameArtist: boolean;
  overlap: number;
  difference: number;
}

function compareCandidates(left: RankedCandidate, right: RankedCandidate): number {
  return (
    Number(right.isrcMatch) - Number(left.isrcMatch) ||
    Number(right.confident) - Number(left.confident) ||
    Number(right.sameArtist) - Number(left.sameArtist) ||
    Number(right.sameTitle) - Number(left.sameTitle) ||
    right.overlap - left.overlap ||
    (left.difference < right.difference ? -1 : Number(left.difference > right.difference))
  );
}

export function matchTrack(source: Track, candidates: readonly Track[]): TrackMatch {
  const original = describeTrack(source);
  const ranked: RankedCandidate[] = [];

  for (const track of candidates) {
    const candidate = describeTrack(track);
    const isrcMatch = original.isrc !== undefined && original.isrc === candidate.isrc;
    const sameTitle = original.titleKey !== "" && original.titleKey === candidate.titleKey;
    const sameArtist = original.artistKey !== "" && original.artistKey === candidate.artistKey;
    const overlap = !sameTitle && sameArtist ? titleOverlap(original.titleKey, candidate.titleKey) : 0;
    if (!isrcMatch && !sameTitle && overlap < 0.75) continue;
    const difference = durationDifference(source, track);
    const conflictingIsrc = original.isrc !== undefined && candidate.isrc !== undefined && !isrcMatch;
    const confident =
      sameTitle &&
      sameArtist &&
      difference <= durationToleranceMs &&
      !original.version &&
      !candidate.version &&
      !conflictingIsrc;

    ranked.push({ track, isrcMatch, confident, sameTitle, sameArtist, overlap, difference });
  }

  const seen = new Set<string>();
  const unique = ranked.sort(compareCandidates).filter(({ track }) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
  const options = unique.map(({ track }) => track);
  const best = unique[0];

  if (!best) return { status: "missing", candidates: options, selectedId: null };
  if (best.isrcMatch || (best.confident && !unique[1]?.confident)) {
    return { status: "confident", candidates: options, selectedId: best.track.id };
  }

  return { status: "uncertain", candidates: options, selectedId: null };
}
