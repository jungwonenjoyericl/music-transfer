import { followAppleArtist, searchAppleArtists } from "./apple";
import type { Artist } from "./artist-types";
import { directions, providers, type Provider, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { normalizeText } from "./matching";
import { followSoundCloudArtist, getSoundCloudFollowedArtists, soundCloudArtistSearch } from "./soundcloud";
import { followSpotifyArtist, getSpotifyFollowedArtists, spotifyArtistSearch } from "./spotify";
import { WriteRejected } from "./transfer";
import type { WorkflowSession } from "./workflow-session";
import { followYouTubeArtist, getYouTubeFollowedArtists, youtubeArtistSearch } from "./youtube";

const liveAdapters = {
  spotify: { list: getSpotifyFollowedArtists, lookup: spotifyArtistSearch, follow: followSpotifyArtist },
  soundcloud: { list: getSoundCloudFollowedArtists, lookup: soundCloudArtistSearch, follow: followSoundCloudArtist },
  youtube: { list: getYouTubeFollowedArtists, lookup: youtubeArtistSearch, follow: followYouTubeArtist },
};

const demoSource = [
  ["alva", "Alva Jun"],
  ["mira", "Mira Norr"],
  ["signe", "Signe Väst"],
  ["linnea", "Linnea Hav"],
  ["stenbron", "Stenbron"],
];
const demoCatalog = [
  ...demoSource.filter(([id]) => id !== "linnea" && id !== "signe"),
  ["signe", "Signe Väst", "Soloartist · akustisk pop"],
  ["signe-band", "Signe Väst", "Band · indiepop"],
  ["linnea-music", "Linnea Hav Musik"],
];

function demoArtists(provider: Provider, entries: string[][]): Artist[] {
  return entries.map(([id, name, description]) => ({ id: `${provider}-${id}`, name, description }));
}

function readDemoFollowing(provider: Provider): Artist[] {
  return demoArtists(provider, [["mira", "Mira Norr"]]);
}

export function artistCatalog(direction: TransferDirection, session: WorkflowSession) {
  const { source, target } = directions[direction];
  if (source === "apple") throw new AppError("Apple Music kan användas som mål för artistfavoriter.", 400);

  if (session.demo) {
    return {
      async sourceArtists() { return demoArtists(source, demoSource); },
      async following() { return target === "apple" ? [] : readDemoFollowing(target); },
      async search(query: string) {
        const name = normalizeText(query);
        return demoArtists(target, demoCatalog.filter(([, artist]) => normalizeText(artist) === name));
      },
      async follow(id: string) {
        if (id === `${target}-stenbron`) {
          throw new WriteRejected(`${providers[target]} kunde inte lägga till följningen i demoläget.`, 422);
        }
      },
    };
  }

  const sourceArtists = liveAdapters[source].list;
  if (target !== "apple") {
    const { list: following, lookup, follow } = liveAdapters[target];
    let search: ReturnType<typeof lookup> | undefined;
    return {
      sourceArtists,
      following,
      search: async (query: string) => (await (search ??= lookup()))(query),
      follow,
    };
  }

  const apple = session.connections.apple;
  if (!apple) throw new AppError("Anslut Apple Music för att fortsätta.", 401);
  return {
    sourceArtists,
    async following(): Promise<Artist[]> { return []; },
    search: (query: string) => searchAppleArtists(apple.storefront, query),
    follow: (id: string) => followAppleArtist(apple.token, id),
  };
}
