import { getAppleLibraryTracks, saveAppleLibraryTracks } from "./apple";
import { providerAdapter } from "./catalog";
import { demoTransferTarget, readDemoSavedSongs } from "./demo";
import { directions, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { savedSongsSource, savedSongsSourceId, supportsSavedSongsLibrary, type SavedSongsDestination } from "./saved-song-options";
import { getSoundCloudLikedTracks, likeSoundCloudTrack } from "./soundcloud";
import { getSpotifySavedTracks, saveSpotifyTracks } from "./spotify";
import { WriteRejected, type TransferTarget } from "./transfer";
import { assertDirectionAccess, savedSongsAccess, type WorkflowSession } from "./workflow-session";
import { getYouTubeLikedMusic } from "./youtube";

const libraryUrls = {
  apple: "https://music.apple.com/library/songs",
  soundcloud: "https://soundcloud.com/you/likes",
  spotify: "https://open.spotify.com/collection/tracks",
};

export function assertSavedSongsAccess(direction: TransferDirection, session: WorkflowSession, destination: SavedSongsDestination) {
  const { source, target, sourceName, targetName } = directions[direction];
  if (destination === "library" && !supportsSavedSongsLibrary(target)) {
    throw new AppError(`Välj en spellista för att kopiera låtar till ${targetName}.`);
  }
  if (session.demo) return;
  if (!savedSongsAccess(source, session.connections).savedSongsCanRead) {
    throw new AppError(`Anslut ${sourceName} igen och godkänn att appen får läsa dina sparade låtar.`, 403);
  }
  if (destination === "playlist") {
    assertDirectionAccess(session, direction);
  } else if (!savedSongsAccess(target, session.connections).savedSongsCanSave) {
    throw new AppError(`Anslut ${targetName} igen och godkänn att appen får spara låtar i biblioteket.`, 403);
  }
}

export async function readSavedSongs(direction: TransferDirection, session: WorkflowSession) {
  const { source } = directions[direction];
  if (session.demo) return readDemoSavedSongs(source);

  const read = {
    apple: () => {
      const apple = session.connections.apple;
      if (!apple) throw new AppError("Anslut Apple Music för att läsa biblioteket.", 401);
      return getAppleLibraryTracks(apple.token, apple.storefront);
    },
    soundcloud: getSoundCloudLikedTracks,
    spotify: getSpotifySavedTracks,
    youtube: getYouTubeLikedMusic,
  };
  const tracks = await read[source]();
  return { playlist: { ...savedSongsSource(source), trackCount: tracks.length }, tracks };
}

export async function savedSongsTransferTarget(
  direction: TransferDirection, session: WorkflowSession, destination: SavedSongsDestination,
): Promise<TransferTarget> {
  const { target } = directions[direction];
  if (destination === "playlist") {
    return session.demo ? demoTransferTarget(savedSongsSourceId, direction) : providerAdapter(target, session).transfer();
  }
  if (target === "youtube") throw new AppError("Måltjänsten kräver en spellista.");
  return {
    async create() {
      return { id: `saved-songs-${target}`, url: session.demo ? undefined : libraryUrls[target] };
    },
    async append(_id, trackIds) {
      if (session.demo) return;
      switch (target) {
        case "apple": {
          const apple = session.connections.apple;
          if (!apple) throw new WriteRejected("Anslut Apple Music igen.", 401);
          await saveAppleLibraryTracks(apple.token, apple.storefront, trackIds);
          break;
        }
        case "soundcloud":
          if (trackIds.length !== 1) throw new WriteRejected("SoundCloud tar emot en gillning åt gången.", 400);
          return likeSoundCloudTrack(trackIds[0]);
        case "spotify":
          await saveSpotifyTracks(trackIds);
          break;
      }
    },
  };
}

export function savedSongsWriteLimit(direction: TransferDirection, destination: SavedSongsDestination): number | undefined {
  const { target } = directions[direction];
  if (target === "youtube" || (target === "soundcloud" && destination === "library")) return 1;
  if (destination === "library") return 20;
}
