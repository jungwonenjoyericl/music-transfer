import type { TransferDirection } from "./direction";

export interface Artist {
  id: string;
  name: string;
  url?: string;
  artworkUrl?: string;
  description?: string;
  alreadyFollowing?: boolean;
}

export interface ArtistPreviewRow {
  position: number;
  artist: Artist;
  status: "match" | "review" | "missing";
  candidates: Artist[];
  selectedId: string | null;
}

export interface ArtistPreview {
  previewId: string;
  direction: TransferDirection;
  rows: ArtistPreviewRow[];
}

export interface ArtistResultRow {
  position: number;
  name: string;
  target?: Artist;
  outcome: "pending" | "followed" | "requested" | "already-followed" | "skipped" | "failed" | "unconfirmed";
  message?: string;
}

export interface ArtistProgress {
  previewId: string;
  direction: TransferDirection;
  state: "pending" | "running" | "paused" | "completed" | "interrupted";
  rows: ArtistResultRow[];
  message?: string;
  retryAt?: number;
}
