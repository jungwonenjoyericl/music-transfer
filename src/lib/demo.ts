import { AppError } from "./errors";
import type { LookupTarget } from "./preview";
import type { TransferTarget } from "./transfer";
import type { Track } from "./types";
import type { SpotifyPlaylist, SpotifySourceTrack } from "./workflow-types";

function song(
  id: string,
  title: string,
  artist: string,
  durationMs: number,
  album: string,
  isrc?: string,
): Track {
  return { id, title, artist, durationMs, album, isrc };
}

const tracks = [
  song("01", "Fönster mot gården", "Signe Väst", 218_000, "Stilla rum", "SEMTX2600001"),
  song("02", "Silverlinjen", "Mira Norr", 195_000, "Över taken"),
  song("03", "Mellan två städer", "The Quiet Signals", 231_000, "Korta avstånd", "SEMTX2600003"),
  song("04", "Så nära", "Alva Jun", 204_000, "Så nära"),
  song("05", "Efter regnet", "Glänta", 243_000, "Hållplats", "SEMTX2600005"),
  song("06", "Blå timmen", "Joakim Ljus", 267_000, "Flytande ljus"),
  song("07", "Ingen sover än", "Mira Norr", 183_000, "Över taken"),
  song("08", "Långt härifrån", "Juni & Atlas", 228_000, "Hem till dig"),
  song("09", "Där vi väntar", "Linnea Hav", 199_000, "Samma himmel"),
  song("10", "Sista stationen", "Norrsken Studio", 217_000, "Depån"),
  song("11", "Falkenberg", "Stenbron", 209_000, "Falkenberg", "SEMTX2600011"),
  song("12", "Hemväg", "Signe Väst", 201_000, "Stilla rum"),
];

const sources = tracks.map<SpotifySourceTrack>((track) => ({
  track: { ...track, id: `spotify-${track.id}` },
  ...(track.id === "10" ? { unavailable: true } : {}),
}));

const catalog = tracks.flatMap<Track>((track) => {
  const apple = { ...track, id: `apple-${track.id}` };
  switch (track.id) {
    case "04":
      return [
        { ...apple, title: "Så nära (Live)", album: "Live på Fylkingen", durationMs: 216_000 },
        { ...apple, id: "apple-04-acoustic", title: "Så nära (Acoustic)", album: "Stillsamma versioner", durationMs: 197_000 },
      ];
    case "07":
      return [{ ...apple, title: "Ingen sover än (Remix)", album: "Över taken (Remixer)", durationMs: 210_000 }];
    case "09":
    case "10":
      return [];
    default:
      return [{ ...apple, durationMs: track.durationMs ? track.durationMs + 380 : null }];
  }
});

const lists = [
  { id: "kvallsskiftet", name: "Kvällsskiftet", positions: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { id: "sondag-i-juni", name: "Söndag i juni", positions: [1, 10, 4, 11, 8] },
  {
    id: "nattbussen-hem",
    name: "Nattbussen hem",
    description: "Demolistan simulerar ett Apple Music-fel för låten Blå timmen.",
    positions: [7, 2, 5, 4, 0, 5],
  },
];

export function demoPlaylists(): SpotifyPlaylist[] {
  return lists.map(({ positions, ...list }) => ({ ...list, owner: "Demobibliotek", trackCount: positions.length }));
}

export function demoPlaylistTracks(id: string): SpotifySourceTrack[] {
  const list = lists.find((playlist) => playlist.id === id);
  if (!list) throw new AppError("Demospellistan finns inte.", 404);
  return list.positions.map((position) => sources[position]);
}

export const demoLookupTarget: LookupTarget = {
  async byIsrc(isrc) {
    return catalog.filter((track) => track.isrc === isrc);
  },
  async search(track) {
    return catalog.filter((candidate) => candidate.title.startsWith(track.title));
  },
};

export function demoTransferTarget(playlistId: string): TransferTarget {
  return {
    async create() {
      return { id: "demo-apple-playlist" };
    },
    async append(_id, trackId) {
      if (playlistId === "nattbussen-hem" && trackId === "apple-06") {
        throw new AppError("Demoläget simulerade att Apple Music avvisade låten.", 422);
      }
    },
  };
}
