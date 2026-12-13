import type { Provider } from "./direction";
import type { SourcePlaylist } from "./workflow-types";

export const savedSongsSourceId = "saved-songs";
export const savedSongsPlaylistName = "Liked Songs";
export type SavedSongsDestination = "library" | "playlist";

const sourceNames: Record<Provider, string> = {
  apple: "Library tracks",
  soundcloud: "Liked tracks",
  spotify: "Liked tracks",
  youtube: "Liked music videos",
};

export function savedSongsSource(provider: Provider): SourcePlaylist {
  return { id: savedSongsSourceId, name: sourceNames[provider] };
}

export function supportsSavedSongsLibrary(provider: Provider): boolean {
  return provider !== "youtube";
}
