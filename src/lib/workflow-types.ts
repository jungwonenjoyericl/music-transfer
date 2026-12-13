import type { Provider, TransferDirection } from "./direction";
import type { MatchStatus, Track } from "./types";

export interface SourcePlaylist {
  id: string;
  name: string;
  description?: string;
  owner?: string;
  trackCount?: number;
  artworkUrl?: string;
}

export interface PlaylistDestination {
  id: string;
  name: string;
  url?: string;
}

export interface SourceTrack {
  track: Track;
  unavailable?: boolean;
}

export interface SessionStatus {
  demo: boolean;
  providers: Record<Provider, {
    available: boolean;
    connected: boolean;
    canWrite: boolean;
    artistCanRead: boolean;
    artistCanFollow: boolean;
    savedSongsCanRead: boolean;
    savedSongsCanSave: boolean;
    canReadRecentTracks: boolean;
    canReadTopTracks: boolean;
  }>;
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
  alreadyPresent?: boolean;
}

export interface PreviewResponse {
  previewId: string;
  direction: TransferDirection;
  playlist: SourcePlaylist;
  rows: PreviewRow[];
  destination?: PlaylistDestination;
  savedSongsDestination?: "library";
  retryOf?: string;
  targetOnly?: true;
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
  remaining: number;
  unconfirmed: number;
  failures: { position: number; title?: string; message: string }[];
  url?: string;
  alreadyPresent?: number;
  canRetry?: boolean;
  destinationName?: string;
  library?: boolean;
}

export interface TransferProgress {
  previewId: string;
  direction: TransferDirection;
  state: "pending" | "running" | "paused" | "completed" | "interrupted";
  result: TransferResult;
  message?: string;
  retryAt?: number;
  targetOnly?: true;
}
