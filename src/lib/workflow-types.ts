import type { TransferDirection } from "./direction";
import type { MatchStatus, Track } from "./types";

export interface SourcePlaylist {
  id: string;
  name: string;
  description?: string;
  owner?: string;
  trackCount?: number;
  artworkUrl?: string;
}

export interface SourceTrack {
  track: Track;
  unavailable?: boolean;
}

export interface SessionStatus {
  demo: boolean;
  spotifyConnected: boolean;
  spotifyCanWrite: boolean;
  appleConnected: boolean;
}

export interface PreviewRow {
  position: number;
  track: Track;
  status: MatchStatus | "unavailable";
  candidates: Track[];
  selectedId: string | null;
}

export interface PreviewResponse {
  previewId: string;
  direction: TransferDirection;
  playlist: SourcePlaylist;
  rows: PreviewRow[];
}

export interface TransferItem {
  position: number;
  trackId: string | null;
}

export interface TransferResult {
  name: string;
  copied: number;
  skipped: number;
  failed: number;
  failures: { position: number; message: string }[];
  url?: string;
}
