import { createPrivateKey, sign } from "node:crypto";
import { AppError } from "@/lib/errors";
import { providerHttpsUrl } from "@/lib/provider-url";
import { rateLimitRetryAt, WriteRejected } from "@/lib/transfer";
import type { Album } from "@/lib/album-types";
import type { Artist } from "@/lib/artist-types";
import type { Track } from "@/lib/types";
import type { SourcePlaylist, SourceTrack } from "@/lib/workflow-types";

const appleApi = "https://api.music.apple.com/v1";

type AppleSong = {
  id: string;
  type?: string;
  attributes?: {
    name: string;
    artistName: string;
    albumName?: string;
    durationInMillis?: number;
    isrc?: string;
    previews?: { url?: string }[];
    url?: string;
    playParams?: { catalogId?: string };
  };
  relationships?: { library?: { data?: { id: string; type: string }[] } };
};

type AppleLibraryPlaylist = {
  id: string;
  type: string;
  attributes?: { name: string; canEdit?: boolean; description?: { standard?: string } };
};

type AppleArtist = {
  id: string;
  attributes?: { name?: string; url?: string; artwork?: { url?: string } };
};

type AppleAlbum = {
  id: string;
  type: string;
  attributes?: { name?: string; artistName?: string; trackCount?: number; releaseDate?: string; url?: string; artwork?: { url?: string } };
};

type ApplePage<T> = { data?: T[]; next?: string };
const catalogArtistId = /^\d+$/;

export function getAppleDeveloperToken(origin?: string): string {
  const teamId = process.env.APPLE_MUSIC_TEAM_ID;
  const keyId = process.env.APPLE_MUSIC_KEY_ID;
  const pem = process.env.APPLE_MUSIC_PRIVATE_KEY;
  if (!teamId || !keyId || !pem) {
    throw new AppError("Apple Music saknar serverkonfiguration.", 503);
  }

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: keyId, typ: "JWT" };
  const claims = {
    iss: teamId,
    iat: now,
    exp: now + (origin ? 86_400 : 1_200),
    ...(origin ? { origin: [origin] } : {}),
  };
  const unsigned = [header, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".");

  try {
    const key = createPrivateKey(pem.replace(/\\n/g, "\n"));
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      throw new Error("MusicKit requires a P-256 key.");
    }
    const signature = sign("sha256", Buffer.from(unsigned), {
      key,
      dsaEncoding: "ieee-p1363",
    });
    return `${unsigned}.${signature.toString("base64url")}`;
  } catch {
    throw new AppError("Apple Musics privata nyckel kunde inte läsas.", 503);
  }
}

async function appleRequest(
  path: string,
  musicUserToken?: string,
  write?: { body?: object; invalidItemMessage?: string },
): Promise<Response> {
  const headers = new Headers({
    Authorization: `Bearer ${getAppleDeveloperToken()}`,
    Accept: "application/json",
  });
  if (musicUserToken) headers.set("Music-User-Token", musicUserToken);
  if (write?.body) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`${appleApi}${path}`, {
      method: write ? "POST" : "GET",
      headers,
      ...(write?.body ? { body: JSON.stringify(write.body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("Apple Music svarade inte. Kontrollera biblioteket om kopieringen redan har startat.", 502);
  }

  if (response.status === 401 || response.status === 403) {
    if (!musicUserToken) throw new AppError("Apple Music nekade katalogåtkomst. Kontrollera utvecklaruppgifterna för MusicKit.", 502);
    const message = "Apple Music nekade åtkomst. Anslut Apple Music igen och kontrollera att abonnemanget är aktivt.";
    if (write) throw new WriteRejected(message, 403);
    throw new AppError(message, 403);
  }
  if (response.status === 429) {
    const message = "Apple Music begränsar antalet anrop just nu.";
    if (write) throw new WriteRejected(message, 429, rateLimitRetryAt(response));
    throw new AppError(`${message} Försök igen om en stund.`, 429);
  }
  if (write?.invalidItemMessage && (response.status === 400 || response.status === 422)) {
    throw new WriteRejected(write.invalidItemMessage, 422);
  }
  if (response.status === 404) {
    const message = "Apple Music kunde inte hitta det begärda innehållet.";
    if (write) throw new WriteRejected(message, 404);
    throw new AppError(message, 404);
  }
  if (!response.ok) {
    throw new AppError("Apple Music kunde inte slutföra anropet.", 502);
  }
  return response;
}

async function appleJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new AppError("Apple Music returnerade ett oväntat svar.", 502);
  }
}

export async function verifyAppleMusicUserToken(token: string): Promise<{ storefront: string }> {
  const response = await appleRequest("/me/storefront", token);
  const payload = await appleJson<{ data?: { id: string }[] }>(response);
  const storefront = payload.data?.[0]?.id;
  if (!storefront || !/^[a-z]{2}$/.test(storefront)) {
    throw new AppError("Det gick inte att hitta regionen för ditt Apple Music-konto.", 502);
  }
  return { storefront };
}

function toTrack({ id, attributes }: AppleSong): Track | undefined {
  if (!attributes?.name || !attributes.artistName) return;
  return {
    id,
    title: attributes.name,
    artist: attributes.artistName,
    durationMs: attributes.durationInMillis ?? null,
    isrc: attributes.isrc,
    album: attributes.albumName,
    previewUrl: attributes.previews?.map(({ url }) => providerHttpsUrl(url, [
      "audio-ssl.itunes.apple.com", "audio.itunes.apple.com", "audio-ssl.mzstatic.com", "audio.mzstatic.com",
    ])).find(Boolean),
    providerUrl: appleMusicUrl(attributes.url),
  };
}

function toTracks(songs: AppleSong[]): Track[] {
  return songs.flatMap((song) => toTrack(song) ?? []);
}

export async function findAppleTracksByIsrc(storefront: string, isrc: string): Promise<Track[]> {
  const params = new URLSearchParams({ "filter[isrc]": isrc });
  const response = await appleRequest(`/catalog/${encodeURIComponent(storefront)}/songs?${params}`);
  const payload = await appleJson<{ data?: AppleSong[] }>(response);
  return toTracks(payload.data ?? []);
}

export async function searchAppleTracks(storefront: string, query: string): Promise<Track[]> {
  const params = new URLSearchParams({
    term: query,
    types: "songs",
    limit: "10",
  });
  const response = await appleRequest(`/catalog/${encodeURIComponent(storefront)}/search?${params}`);
  const payload = await appleJson<{ results?: { songs?: { data?: AppleSong[] } } }>(response);
  return toTracks(payload.results?.songs?.data ?? []);
}

function appleMusicUrl(value: string | undefined): string | undefined {
  return providerHttpsUrl(value, ["music.apple.com", "geo.music.apple.com"]);
}

export async function searchAppleArtists(storefront: string, query: string): Promise<Artist[]> {
  const params = new URLSearchParams({ term: query, types: "artists", limit: "10" });
  const response = await appleRequest(`/catalog/${encodeURIComponent(storefront)}/search?${params}`);
  const payload = await appleJson<{ results?: { artists?: { data?: AppleArtist[] } } }>(response);
  return (payload.results?.artists?.data ?? []).flatMap(({ id, attributes }) => {
    const name = attributes?.name?.trim();
    if (!name || !catalogArtistId.test(id)) return [];
    const artworkUrl = attributes?.artwork?.url?.replaceAll("{w}", "160").replaceAll("{h}", "160");
    return [{
      id,
      name,
      url: appleMusicUrl(attributes?.url),
      artworkUrl: providerHttpsUrl(artworkUrl, [
        "is1-ssl.mzstatic.com", "is2-ssl.mzstatic.com", "is3-ssl.mzstatic.com",
        "is4-ssl.mzstatic.com", "is5-ssl.mzstatic.com",
      ]),
    }];
  });
}

export async function followAppleArtist(token: string, id: string): Promise<void> {
  const invalidItemMessage = "Apple Music kunde inte lägga till den här artisten som favorit.";
  if (!catalogArtistId.test(id)) throw new WriteRejected(invalidItemMessage, 422);
  const query = new URLSearchParams({ "ids[artists]": id });
  const response = await appleRequest(`/me/favorites?${query}`, token, { invalidItemMessage });
  if (response.status !== 202) throw new AppError("Apple Music bekräftade inte favoritbegäran.", 502);
}

export async function createApplePlaylist(token: string, name: string): Promise<{ id: string; url?: string }> {
  const response = await appleRequest("/me/library/playlists", token, {
    body: { attributes: { name } },
  });
  const payload = await appleJson<{ data?: { id: string; attributes?: { url?: string } }[] }>(response);
  const playlist = payload.data?.[0];
  if (!playlist?.id) {
    throw new AppError("Apple Music bekräftade inte att spellistan skapades. Kontrollera biblioteket innan du försöker igen.", 502);
  }
  const url = appleMusicUrl(playlist.attributes?.url);
  return { id: playlist.id, ...(url ? { url } : {}) };
}

export async function addApplePlaylistTracks(token: string, playlistId: string, trackIds: string[]): Promise<void> {
  if (trackIds.length === 0) return;
  await appleRequest(`/me/library/playlists/${encodeURIComponent(playlistId)}/tracks`, token, {
    body: { data: trackIds.map((id) => ({ id, type: "songs" })) },
    invalidItemMessage: "Apple Music kunde inte lägga till den här låten.",
  });
}

export async function saveAppleLibraryTracks(token: string, storefront: string, trackIds: string[]): Promise<void> {
  return saveAppleLibraryResources(token, storefront, "songs", trackIds);
}

export async function saveAppleLibraryAlbum(token: string, storefront: string, albumId: string): Promise<void> {
  return saveAppleLibraryResources(token, storefront, "albums", [albumId]);
}

async function saveAppleLibraryResources(token: string, storefront: string, resource: "songs" | "albums", trackIds: string[]) {
  const ids = [...new Set(trackIds)];
  if (!ids.length) return;
  const invalidItemMessage = `Apple Music kunde inte lägga till ${resource === "songs" ? "den här låten" : "det här albumet"} i biblioteket.`;
  if (ids.some((id) => !/^\d+$/.test(id))) throw new WriteRejected(invalidItemMessage, 422);

  const input = new URLSearchParams({ [`ids[${resource}]`]: ids.join(",") });
  const accepted = await appleRequest(`/me/library?${input}`, token, { invalidItemMessage });
  if (accepted.status !== 202) throw new AppError("Apple Music bekräftade inte biblioteksbegäran.", 502);

  // An accepted request can omit resources or take time to appear in the library.
  const query = new URLSearchParams({ ids: ids.join(","), relate: "library" });
  const path = `/catalog/${encodeURIComponent(storefront)}/${resource}?${query}`;
  for (const delay of [0, 500, 1000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const { data } = await appleJson<ApplePage<AppleSong>>(await appleRequest(path, token));
      const saved = new Set((data ?? []).filter(({ relationships }) =>
        relationships?.library?.data?.some(({ id, type }) => Boolean(id) && type === `library-${resource}`),
      ).map(({ id }) => id));
      if (ids.every((id) => saved.has(id))) return;
    } catch (error) {
      if (!(error instanceof AppError) || error.status !== 404) break;
    }
  }
  throw new AppError(`Apple Music tog emot begäran men ${resource === "songs" ? "låtarna" : "albumet"} kunde ännu inte bekräftas i biblioteket.`, 502);
}

async function* libraryPages<T>(path: string, token: string) {
  const first = new URL(`${appleApi}${path}`);
  const visited = new Set<string>();
  let url: URL | undefined = first;

  while (url) {
    if (url.origin !== first.origin || url.pathname !== first.pathname || visited.has(url.href)) {
      throw new AppError("Apple Music skickade en ogiltig pagineringslänk.", 502);
    }
    visited.add(url.href);
    const page: ApplePage<T> = await appleJson(await appleRequest(`${path}${url.search}`, token));
    if (!Array.isArray(page.data)) throw new AppError("Apple Music skickade ett oväntat bibliotekssvar.", 502);
    yield page.data;
    url = page.next ? new URL(page.next, url) : undefined;
  }
}

function toSourcePlaylist(playlist?: AppleLibraryPlaylist): SourcePlaylist | undefined {
  if (playlist?.type !== "library-playlists" || playlist.attributes?.canEdit !== true || !playlist.attributes.name) return;
  return {
    id: playlist.id,
    name: playlist.attributes.name,
    description: playlist.attributes.description?.standard,
  };
}

export async function getApplePlaylists(token: string): Promise<SourcePlaylist[]> {
  const playlists: SourcePlaylist[] = [];
  for await (const page of libraryPages<AppleLibraryPlaylist>("/me/library/playlists", token)) {
    for (const resource of page) {
      const playlist = toSourcePlaylist(resource);
      if (playlist) playlists.push(playlist);
    }
  }
  return playlists;
}

function songCatalogId(song: AppleSong): string | undefined {
  return song.type === "songs" ? song.id : song.attributes?.playParams?.catalogId;
}

async function catalogIsrcs(storefront: string, songs: AppleSong[]) {
  const ids = [...new Set(songs.flatMap((song) => {
    const id = songCatalogId(song);
    return song.attributes?.isrc || !id || !/^\d+$/.test(id) ? [] : [id];
  }))];
  const codes = new Map<string, string>();
  const batchSize = 50;

  for (let start = 0; start < ids.length; start += batchSize) {
    const params = new URLSearchParams({ ids: ids.slice(start, start + batchSize).join(",") });
    try {
      const response = await appleRequest(`/catalog/${encodeURIComponent(storefront)}/songs?${params}`);
      const payload = await appleJson<ApplePage<AppleSong>>(response);
      for (const song of payload.data ?? []) {
        if (song.attributes?.isrc) codes.set(song.id, song.attributes.isrc);
      }
    } catch (error) {
      // Library songs can outlive their catalog entries. Metadata matching still works.
      if (!(error instanceof AppError) || error.status !== 404) throw error;
    }
  }
  return codes;
}

function librarySong(song: AppleSong | null): song is AppleSong {
  return song?.type === "library-songs" || song?.type === "songs";
}

export async function getAppleLibraryTracks(token: string, storefront: string): Promise<SourceTrack[]> {
  const entries: (AppleSong | null)[] = [];
  for await (const page of libraryPages<AppleSong | null>("/me/library/songs", token)) entries.push(...page);
  return toSourceTracks(entries, storefront);
}

export async function getAppleRecentlyPlayedTracks(token: string, storefront: string): Promise<SourceTrack[]> {
  const { data } = await appleJson<ApplePage<AppleSong | null>>(await appleRequest("/me/recent/played/tracks?limit=30", token));
  if (!Array.isArray(data)) throw new AppError("Apple Music skickade ett oväntat svar för nyligen spelade låtar.", 502);
  return toSourceTracks(data, storefront);
}

function appleAlbum(resource?: AppleAlbum): Album | undefined {
  if (!resource) return;
  const { id, type, attributes } = resource;
  if (!attributes?.name?.trim() || !attributes.artistName?.trim()) return;
  if (type !== "library-albums" && (type !== "albums" || !/^\d+$/.test(id))) return;
  return {
    id, title: attributes.name, artist: attributes.artistName, trackCount: attributes.trackCount, releaseDate: attributes.releaseDate,
    url: appleMusicUrl(attributes.url),
    artworkUrl: providerHttpsUrl(attributes.artwork?.url?.replaceAll("{w}", "160").replaceAll("{h}", "160"), [
      "is1-ssl.mzstatic.com", "is2-ssl.mzstatic.com", "is3-ssl.mzstatic.com", "is4-ssl.mzstatic.com", "is5-ssl.mzstatic.com",
    ]),
  };
}

export async function getAppleLibraryAlbums(token: string): Promise<Album[]> {
  const albums: Album[] = [];
  for await (const page of libraryPages<AppleAlbum>("/me/library/albums", token)) {
    albums.push(...page.flatMap((album) => appleAlbum(album) ?? []));
  }
  return albums;
}

function libraryAlbumPath(id: string) {
  if (!/^[a-z0-9][a-z0-9._-]{0,255}$/i.test(id)) throw new AppError("Välj ett giltigt Apple Music-album.");
  return `/me/library/albums/${encodeURIComponent(id)}`;
}

export async function getAppleLibraryAlbum(id: string, token: string): Promise<Album> {
  const { data } = await appleJson<ApplePage<AppleAlbum>>(await appleRequest(libraryAlbumPath(id), token));
  const album = appleAlbum(data?.find((item) => item.id === id && item.type === "library-albums"));
  if (!album) throw new AppError("Albumet finns inte i ditt Apple Music-bibliotek.", 404);
  return album;
}

export async function readAppleAlbumTracks(id: string, token: string, storefront: string): Promise<SourceTrack[]> {
  const tracks: (AppleSong | null)[] = [];
  for await (const page of libraryPages<AppleSong | null>(`${libraryAlbumPath(id)}/tracks`, token)) tracks.push(...page);
  return toSourceTracks(tracks, storefront);
}

export async function searchAppleAlbums(storefront: string, query: string): Promise<Album[]> {
  const params = new URLSearchParams({ term: query, types: "albums", limit: "10" });
  const { results } = await appleJson<{ results?: { albums?: ApplePage<AppleAlbum> } }>(
    await appleRequest(`/catalog/${encodeURIComponent(storefront)}/search?${params}`),
  );
  return results?.albums?.data?.flatMap((resource) => appleAlbum(resource) ?? []) ?? [];
}

export async function readApplePlaylist(playlistId: string, token: string, storefront: string) {
  if (!/^[a-z0-9][a-z0-9._-]{0,255}$/i.test(playlistId)) {
    throw new AppError("Apple Music-spellistans ID är ogiltigt.");
  }
  const path = `/me/library/playlists/${encodeURIComponent(playlistId)}`;
  const payload = await appleJson<ApplePage<AppleLibraryPlaylist>>(await appleRequest(path, token));
  const playlist = toSourcePlaylist(payload.data?.[0]);
  if (!playlist) throw new AppError("Välj en spellista som du kan redigera i Apple Music.", 403);

  const entries: (AppleSong | null)[] = [];
  for await (const page of libraryPages<AppleSong | null>(`${path}/tracks`, token)) entries.push(...page);
  return { playlist, tracks: await toSourceTracks(entries, storefront) };
}

async function toSourceTracks(entries: (AppleSong | null)[], storefront: string): Promise<SourceTrack[]> {
  const isrcs = await catalogIsrcs(storefront, entries.filter(librarySong));
  return entries.map<SourceTrack>((song, position) => {
    const recognizedSong = librarySong(song) ? song : undefined;
    const id = recognizedSong && songCatalogId(recognizedSong);
    const track = recognizedSong && toTrack(recognizedSong);
    if (track) return { track: { ...track, catalogId: id, isrc: track.isrc ?? (id ? isrcs.get(id) : undefined) } };
    return {
      track: {
        id: song?.id ?? `apple-unavailable-${position}`,
        title: song?.attributes?.name || "Otillgänglig låt",
        artist: song?.attributes?.artistName ?? "",
        durationMs: song?.attributes?.durationInMillis ?? null,
      },
      unavailable: true,
    };
  });
}
