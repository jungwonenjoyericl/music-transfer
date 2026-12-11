import { demoExamples, directions, type Provider, type TransferDirection } from "./direction";
import type { Album } from "./album-types";
import { AppError } from "./errors";
import { normalizeText } from "./matching";
import type { ListeningSourceId } from "./listening-options";
import type { LookupTarget } from "./preview";
import { savedSongsSource } from "./saved-song-options";
import { WriteRejected, type TransferTarget } from "./transfer";
import type { Track } from "./types";
import type { SourcePlaylist, SourceTrack } from "./workflow-types";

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

function demoCatalog(provider: string): Track[] {
  return tracks.flatMap<Track>((track) => {
    const destination = { ...track, id: `${provider}-${track.id}` };
    switch (track.id) {
      case "04":
        return [
          {
            ...destination, title: "Så nära (Live)", album: "Live på Fylkingen", durationMs: 216_000,
            previewUrl: "/previews/sa-nara-live.mp3",
          },
          {
            ...destination, id: `${destination.id}-acoustic`, title: "Så nära (Acoustic)", album: "Stillsamma versioner",
            durationMs: 197_000, previewUrl: "/previews/sa-nara-acoustic.mp3",
          },
        ];
      case "07":
        return [{
          ...destination, title: "Ingen sover än (Remix)", album: "Över taken (Remixer)", durationMs: 210_000,
          previewUrl: "/previews/ingen-sover-an-remix.mp3",
        }];
      case "09":
        return [{
          ...destination, title: "Där vi väntar än (Akustisk)", durationMs: 205_000,
          previewUrl: "/previews/dar-vi-vantar-an.mp3",
        }];
      case "10":
        return [];
      default:
        return [{ ...destination, durationMs: track.durationMs ? track.durationMs + 380 : null }];
    }
  });
}

const spotifyLists = [
  { id: demoExamples.spotify, name: "Kvällsskiftet", positions: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { id: "sondag-i-juni", name: "Söndag i juni", positions: [1, 10, 4, 11, 8] },
  {
    id: "nattbussen-hem",
    name: "Nattbussen hem",
    description: "Demolistan simulerar ett Apple Music-fel för låten Blå timmen.",
    positions: [7, 2, 5, 4, 0, 5],
  },
];

const appleLists = [
  { id: demoExamples.apple, name: "Studiofavoriter", positions: [2, 1, 3, 0, 6, 8, 9, 10] },
  {
    id: "sena-taget",
    name: "Sena tåget",
    description: "Demolistan simulerar ett Spotify-fel för låten Blå timmen.",
    positions: [7, 2, 5, 4, 0, 5],
  },
];

const lists: Record<Provider, (typeof spotifyLists)[number][]> = {
  spotify: spotifyLists,
  apple: appleLists,
  soundcloud: [
    { id: demoExamples.soundcloud, name: "Nattljus", positions: [7, 3, 1, 6, 8, 11] },
    { id: "regnpaus", name: "Regnpaus", positions: [1, 4, 8, 2, 0] },
  ],
  youtube: [
    { id: demoExamples.youtube, name: "Söndagsmix", positions: [4, 3, 10, 8, 7, 0] },
    { id: "sena-kvallar", name: "Sena kvällar", positions: [8, 11, 6, 3, 1] },
  ],
};

function demoPlaylist({ positions, ...list }: (typeof spotifyLists)[number]): SourcePlaylist {
  return { ...list, owner: "Demobibliotek", trackCount: positions.length };
}

export function demoPlaylists(direction: TransferDirection): SourcePlaylist[] {
  return lists[directions[direction].source].map(demoPlaylist);
}

export function readDemoPlaylist(id: string, direction: TransferDirection) {
  const { source } = directions[direction];
  const list = lists[source].find((playlist) => playlist.id === id);
  if (!list) throw new AppError("Demospellistan finns inte.", 404);
  return {
    playlist: demoPlaylist(list),
    tracks: list.positions.map<SourceTrack>((position) => {
      const track = tracks[position];
      return {
        track: { ...track, id: `${source}-${track.id}` },
        ...(track.id === "10" ? { unavailable: true } : {}),
      };
    }),
  };
}

const demoSavedPositions: Record<Provider, number[]> = {
  apple: [0, 3, 5, 6, 8],
  soundcloud: [3, 4, 6, 7, 11],
  spotify: [1, 2, 3, 4, 9],
  youtube: [0, 3, 4, 7, 10],
};

export function readDemoSavedSongs(source: Provider) {
  const entries = demoSavedPositions[source].map((position) => ({
    track: { ...tracks[position], id: `${source}-${tracks[position].id}` },
  }));
  return { playlist: { ...savedSongsSource(source), trackCount: entries.length }, tracks: entries };
}

const listeningPositions: Record<ListeningSourceId, number[]> = {
  "recently-played": [4, 3, 0, 4, 2, 8],
  "top-tracks-short": [3, 2, 0, 4],
  "top-tracks-medium": [1, 4, 2, 0, 3],
  "top-tracks-long": [2, 1, 4, 0, 7, 3],
};

export function readDemoListeningTracks(id: ListeningSourceId, source: Provider) {
  return listeningPositions[id].map((position) => ({ track: { ...tracks[position], id: `${source}-${tracks[position].id}` } }));
}

const demoAlbums = [
  { id: "stilla-rum", title: "Stilla rum", artist: "Signe Väst", releaseDate: "2022", positions: [0, 11] },
  { id: "stilla-rum-deluxe", title: "Stilla rum (Deluxe)", artist: "Signe Väst", releaseDate: "2024", positions: [0, 11, 3] },
  { id: "over-taken", title: "Över taken", artist: "Mira Norr", releaseDate: "2023", positions: [1, 6] },
];

export function demoLibraryAlbums(provider: Provider, catalog = false): Album[] {
  return demoAlbums.flatMap(({ id, title, artist, releaseDate, positions }) =>
    catalog || id !== "stilla-rum-deluxe"
      ? [{ id: `${provider}-${id}`, title, artist, releaseDate, trackCount: positions.length }]
      : [],
  );
}

export function readDemoAlbumTracks(album: Album, provider: Provider): SourceTrack[] {
  const entry = demoAlbums.find(({ id }) => album.id === `${provider}-${id}`);
  if (!entry) throw new AppError("Albumet finns inte i demobiblioteket.", 404);
  return entry.positions.map((position) => ({ track: { ...tracks[position], id: `${provider}-${tracks[position].id}` } }));
}

export function demoLookupTarget(direction: TransferDirection): LookupTarget {
  const catalog = demoCatalog(directions[direction].target);
  return {
    async byIsrc(isrc) {
      return catalog.filter((track) => track.isrc === isrc);
    },
    async search(query) {
      const terms = normalizeText(query).split(" ").filter(Boolean);
      if (terms.length === 0) return [];
      return catalog.filter((candidate) => {
        const text = normalizeText(`${candidate.title} ${candidate.artist} ${candidate.album ?? ""}`);
        return terms.every((term) => text.includes(term));
      }).slice(0, 10);
    },
  };
}

export function demoTransferTarget(playlistId: string, direction: TransferDirection): TransferTarget {
  const { target: provider, targetName } = directions[direction];
  const failing = playlistId === "sena-taget" || playlistId === "nattbussen-hem";
  return {
    async create() {
      return { id: `demo-${provider}-playlist` };
    },
    async append(_id, trackIds) {
      if (failing && trackIds.includes(`${provider}-06`)) {
        throw new WriteRejected(`Demoläget simulerade att ${targetName} avvisade låten.`, 422);
      }
    },
  };
}
