export interface Track {
  id: string;
  title: string;
  artist: string;
  durationMs: number | null;
  isrc?: string;
  catalogId?: string;
  album?: string;
  previewUrl?: string;
  providerUrl?: string;
  embeddable?: boolean;
}

export type MatchStatus = "confident" | "uncertain" | "missing";

export interface TrackMatch {
  status: MatchStatus;
  candidates: Track[];
  selectedId: string | null;
}
