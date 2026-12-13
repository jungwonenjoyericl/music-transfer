import { directions, type Provider, type TransferDirection } from "./direction";

export interface Album {
  id: string;
  title: string;
  artist: string;
  trackCount?: number;
  releaseDate?: string;
  artworkUrl?: string;
  url?: string;
}

export function supportsAlbumLibrary(provider: Provider): boolean {
  return provider === "spotify" || provider === "apple";
}

export const albumDirections = (Object.keys(directions) as TransferDirection[]).filter((direction) =>
  supportsAlbumLibrary(directions[direction].source));

export interface AlbumPreview {
  previewId: string;
  direction: TransferDirection;
  album: Album;
  candidates: Album[];
}

export interface AlbumSaveResult {
  albumId: string;
  state: "saving" | "saved" | "paused" | "failed" | "unconfirmed";
  message?: string;
  retryAt?: number;
}

export interface AlbumReview {
  kind: "album";
  preview: AlbumPreview;
  result?: AlbumSaveResult;
}

export type AlbumPreviewResponse = AlbumReview | { kind: "playlist"; previewId: string };
