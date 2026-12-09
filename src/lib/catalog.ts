import {
  addApplePlaylistTracks, createApplePlaylist, findAppleTracksByIsrc, getApplePlaylists, readApplePlaylist, searchAppleTracks,
} from "./apple";
import { demoLookupTarget } from "./demo";
import { directions, type Provider, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import type { LookupTarget } from "./preview";
import { getSoundCloudPlaylists, readSoundCloudPlaylist, soundCloudLookupTarget, soundCloudTransferTarget } from "./soundcloud";
import { getSpotifyPlaylists, readSpotifyPlaylist, spotifyLookupTarget, spotifyTransferTarget } from "./spotify";
import type { TransferTarget } from "./transfer";
import type { WorkflowSession } from "./workflow-session";
import type { SourcePlaylist, SourceTrack } from "./workflow-types";
import { getYouTubePlaylists, readYouTubePlaylist, youtubeLookupTarget, youtubeTransferTarget } from "./youtube";

interface ProviderAdapter {
  playlists(): Promise<SourcePlaylist[]>;
  read(playlistId: string): Promise<{ playlist: SourcePlaylist; tracks: SourceTrack[] }>;
  lookup(): LookupTarget | Promise<LookupTarget>;
  transfer(): TransferTarget | Promise<TransferTarget>;
}

const oauthProviders = {
  spotify: { playlists: getSpotifyPlaylists, read: readSpotifyPlaylist, lookup: spotifyLookupTarget, transfer: spotifyTransferTarget },
  soundcloud: { playlists: getSoundCloudPlaylists, read: readSoundCloudPlaylist, lookup: soundCloudLookupTarget, transfer: soundCloudTransferTarget },
  youtube: { playlists: getYouTubePlaylists, read: readYouTubePlaylist, lookup: youtubeLookupTarget, transfer: youtubeTransferTarget },
} satisfies Record<Exclude<Provider, "apple">, ProviderAdapter>;

export function providerAdapter(provider: Provider, session: Extract<WorkflowSession, { demo: false }>): ProviderAdapter {
  if (provider !== "apple") return oauthProviders[provider];

  const apple = session.connections.apple;
  if (!apple) throw new AppError("Anslut Apple Music för att fortsätta.", 401);
  const { token, storefront } = apple;
  return {
    playlists: () => getApplePlaylists(token),
    read: (id) => readApplePlaylist(id, token, storefront),
    lookup: () => ({
      byIsrc: (isrc) => findAppleTracksByIsrc(storefront, isrc),
      search: (query) => searchAppleTracks(storefront, query),
    }),
    transfer: () => ({
      create: (name) => createApplePlaylist(token, name),
      append: (id, trackIds) => addApplePlaylistTracks(token, id, trackIds),
    }),
  };
}

export async function catalogLookup(direction: TransferDirection, session: WorkflowSession): Promise<LookupTarget> {
  if (session.demo) return demoLookupTarget(direction);
  return providerAdapter(directions[direction].target, session).lookup();
}
