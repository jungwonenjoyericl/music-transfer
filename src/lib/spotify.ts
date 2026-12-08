import { AppError } from "@/lib/errors";
import {
  clearSpotifySession,
  refreshSpotifySession,
  requireSpotifySession,
} from "@/lib/spotify-auth";
import type { LookupTarget } from "@/lib/preview";
import { providerHttpsUrl } from "@/lib/provider-url";
import { rateLimitRetryAt, WriteRejected, type TransferTarget } from "@/lib/transfer";
import type { Track } from "@/lib/types";
import type { SourcePlaylist, SourceTrack } from "@/lib/workflow-types";

const spotifyApi = "https://api.spotify.com";
const playlistsPath = "/v1/me/playlists";

interface SpotifyPage<T> {
  items: T[];
  next?: string | null;
}

interface SpotifyPlaylistData {
  id: string;
  name: string;
  description?: string | null;
  owner?: { id: string; display_name?: string | null };
  collaborative?: boolean;
  images?: { url: string }[] | null;
  items?: { total?: number } | null;
  tracks?: { total?: number } | null;
  external_urls?: { spotify?: string };
}

interface SpotifyItemData {
  id?: string | null;
  name?: string;
  type?: string;
  artists?: { name: string }[];
  duration_ms?: number;
  external_ids?: { isrc?: string };
  album?: { name?: string };
  is_local?: boolean;
  is_playable?: boolean;
  restrictions?: { reason?: string };
  preview_url?: string | null;
}

interface SpotifyPlaylistItemData {
  is_local?: boolean;
  item?: SpotifyItemData | null;
  track?: SpotifyItemData | null;
}

function spotifyUrl(path: string, search: Record<string, string> = {}) {
  const url = new URL(path, spotifyApi);
  url.search = new URLSearchParams(search).toString();
  return url;
}

async function spotifyRequest(url: URL, accessToken: string, body?: object): Promise<Response> {
  try {
    return await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError(body
      ? "Spotify bekräftade inte skrivningen. Kontrollera spellistan i Spotify."
      : "Det gick inte att nå Spotify. Försök igen.", 502);
  }
}

function spotifyResponseError(response: Response): AppError | undefined {
  if (response.status === 401) return new AppError("Spotify-anslutningen har upphört. Anslut Spotify igen.", 401);
  if (response.status === 403) {
    return new AppError("Spotify nekade åtkomst. Kontrollera behörigheten till spellistan och att kontot är tillagt i Spotify-appen.", 403);
  }
  if (response.status === 404) return new AppError("Spotify kunde inte hitta spellistan eller visa den för ditt konto.", 404);
  if (response.status === 429) return new AppError("Spotify tar emot för många förfrågningar just nu.", 429);
  if (!response.ok) return new AppError("Spotify kunde inte svara just nu. Försök igen.", 502);
}

async function readSpotifyResponse<T>(response: Response): Promise<T> {
  const error = spotifyResponseError(response);
  if (error) throw error;
  try {
    return (await response.json()) as T;
  } catch {
    throw new AppError("Spotify skickade ett oväntat svar. Försök igen.", 502);
  }
}

export async function verifySpotifyAccount(accessToken: string) {
  const profile = await readSpotifyResponse<{ id?: string }>(
    await spotifyRequest(spotifyUrl("/v1/me"), accessToken),
  );
  if (!profile.id) throw new AppError("Spotify kunde inte identifiera det anslutna kontot.", 502);
  return profile.id;
}

async function createSpotifyClient() {
  let session = await requireSpotifySession();
  let refreshing: Promise<void> | undefined;

  function refresh() {
    refreshing ??= refreshSpotifySession(session).then((updated) => {
      session = updated;
    }).finally(() => { refreshing = undefined; });
    return refreshing;
  }

  function send(url: URL, body?: object) {
    if (body && !session.canWrite) {
      throw new WriteRejected("Anslut Spotify igen och godkänn att appen får skapa privata spellistor.", 403);
    }
    return spotifyRequest(url, session.accessToken, body);
  }

  async function request(url: URL, body?: object) {
    async function refreshBeforeRequest() {
      try {
        await refresh();
      } catch (error) {
        if (body && error instanceof AppError) {
          const retryAt = error.status === 401 ? undefined : Date.now() + 5000;
          throw new WriteRejected(error.message, error.status, retryAt);
        }
        throw error;
      }
    }

    if (session.accessExpiresAt <= Date.now() + 30_000) await refreshBeforeRequest();
    const accessToken = session.accessToken;
    let response = await send(url, body);
    if (response.status === 401) {
      if (session.accessToken === accessToken) await refreshBeforeRequest();
      response = await send(url, body);
      if (response.status === 401) await clearSpotifySession();
    }
    return response;
  }

  return {
    userId: session.userId,
    async get<T>(url: URL) {
      return readSpotifyResponse<T>(await request(url));
    },
    post(url: URL, body: object) {
      return request(url, body);
    },
  };
}

type SpotifyClient = Awaited<ReturnType<typeof createSpotifyClient>>;

async function* spotifyPages<T>(client: SpotifyClient, first: URL) {
  let next: URL | null = first;
  const visited = new Set<string>();
  while (next) {
    if (next.origin !== spotifyApi || next.pathname !== first.pathname || visited.has(next.href)) {
      throw new AppError("Spotify skickade en ogiltig pagineringslänk.", 502);
    }
    visited.add(next.href);
    const page: SpotifyPage<T> = await client.get<SpotifyPage<T>>(next);
    if (!Array.isArray(page.items)) throw new AppError("Spotify skickade ett oväntat svar för spellistan.", 502);
    yield page.items;
    next = page.next ? new URL(page.next, first) : null;
  }
}

async function canSelectPlaylist(playlist: SpotifyPlaylistData, client: SpotifyClient) {
  if (playlist.owner?.id === client.userId) return true;
  if (!playlist.collaborative) return false;

  // Spotify's collaborator flag describes the playlist, so also check the caller's item access.
  try {
    const page = await client.get<SpotifyPage<SpotifyPlaylistItemData>>(
      spotifyUrl(`/v1/playlists/${encodeURIComponent(playlist.id)}/items`, { limit: "1" }),
    );
    return Array.isArray(page.items);
  } catch (error) {
    if (error instanceof AppError && (error.status === 403 || error.status === 404)) return false;
    throw error;
  }
}

export async function getSpotifyPlaylists(): Promise<SourcePlaylist[]> {
  const client = await createSpotifyClient();
  const playlists: SourcePlaylist[] = [];
  for await (const page of spotifyPages<SpotifyPlaylistData>(client, spotifyUrl(playlistsPath, { limit: "50" }))) {
    for (const playlist of page) {
      if (!(await canSelectPlaylist(playlist, client))) continue;
      playlists.push(toPlaylist(playlist));
    }
  }
  return playlists;
}

function toPlaylist(playlist: SpotifyPlaylistData): SourcePlaylist {
  return {
    id: playlist.id,
    name: playlist.name,
    description: playlist.description ?? undefined,
    owner: playlist.owner?.display_name ?? undefined,
    trackCount: playlist.items?.total ?? playlist.tracks?.total,
    artworkUrl: playlist.images?.[0]?.url,
  };
}

async function findAccessiblePlaylist(client: SpotifyClient, playlistId: string): Promise<SourcePlaylist> {
  for await (const page of spotifyPages<SpotifyPlaylistData>(client, spotifyUrl(playlistsPath, { limit: "50" }))) {
    const playlist = page.find((candidate) => candidate.id === playlistId);
    if (playlist && (playlist.owner?.id === client.userId || playlist.collaborative)) return toPlaylist(playlist);
    if (playlist) break;
  }
  throw new AppError("Välj en Spotify-spellista som du äger eller samarbetar på.", 403);
}

function toSourceTrack(entry: SpotifyPlaylistItemData | null, index: number): SourceTrack {
  const source = entry?.item === undefined ? entry?.track : entry.item;
  const artist = source?.artists?.map(({ name }) => name).filter(Boolean).join(", ") ?? "";
  return {
    track: {
      id: source?.id ?? `spotify-unavailable-${index}`,
      title: source?.name || "Otillgänglig låt",
      artist,
      durationMs: source?.duration_ms ?? null,
      isrc: source?.external_ids?.isrc,
      album: source?.album?.name,
    },
    unavailable: Boolean(entry?.is_local || source?.is_local || source?.type !== "track" || !source.id || !source.name || !artist),
  };
}

export async function readSpotifyPlaylist(playlistId: string) {
  if (!/^[\da-zA-Z]{22}$/.test(playlistId)) throw new AppError("Spotify-spellistans ID är ogiltigt.", 400);
  const client = await createSpotifyClient();
  const playlist = await findAccessiblePlaylist(client, playlistId);

  const first = spotifyUrl(`/v1/playlists/${playlistId}/items`, {
    limit: "50",
    additional_types: "track,episode",
  });
  const tracks: SourceTrack[] = [];
  for await (const page of spotifyPages<SpotifyPlaylistItemData | null>(client, first)) {
    for (const entry of page) tracks.push(toSourceTrack(entry, tracks.length));
  }
  return { playlist, tracks };
}

function spotifyCatalogTrack(item: SpotifyItemData): Track[] {
  const { track, unavailable } = toSourceTrack({ item }, 0);
  if (unavailable || item.is_playable === false || item.restrictions?.reason) return [];
  return [{
    ...track,
    previewUrl: providerHttpsUrl(item.preview_url, ["p.scdn.co", "audio-ak-spotify-com.akamaized.net"]),
    providerUrl: /^[a-z\d]{22}$/i.test(track.id) ? `https://open.spotify.com/track/${track.id}` : undefined,
  }];
}

export async function spotifyLookupTarget(): Promise<LookupTarget> {
  const client = await createSpotifyClient();

  async function search(query: string) {
    const { tracks } = await client.get<{ tracks?: SpotifyPage<SpotifyItemData> }>(
      spotifyUrl("/v1/search", { q: query, type: "track", limit: "10" }),
    );
    return tracks?.items.flatMap(spotifyCatalogTrack) ?? [];
  }

  return {
    async byIsrc(isrc) {
      const code = isrc.toUpperCase().replace(/[-\s]/g, "");
      if (!/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(code)) return [];
      const tracks = await search(`isrc:${code}`);
      // A filtered result can omit external_ids in Spotify Development Mode.
      return tracks.map((track) => ({ ...track, isrc: track.isrc ?? code }));
    },
    search,
  };
}

function assertSpotifyWrite(response: Response, addingTracks = false): void {
  const error = spotifyResponseError(response);
  if (!error) return;
  const { status } = response;
  if (addingTracks && (status === 400 || status === 422)) {
    throw new WriteRejected("Spotify kunde inte lägga till den här låten.", 422);
  }
  if (status === 429) throw new WriteRejected(error.message, status, rateLimitRetryAt(response));
  if (status === 401 || status === 403 || status === 404) throw new WriteRejected(error.message, status);
  throw error;
}

export async function spotifyTransferTarget(): Promise<TransferTarget> {
  const client = await createSpotifyClient();
  return {
    async create(name) {
      const response = await client.post(spotifyUrl(playlistsPath), { name, public: false });
      assertSpotifyWrite(response);
      const payload = await readSpotifyResponse<SpotifyPlaylistData>(response);
      if (!payload.id || !/^[\da-zA-Z]{22}$/.test(payload.id)) {
        throw new AppError("Spotify bekräftade inte att spellistan skapades. Kontrollera Spotify innan du försöker igen.", 502);
      }
      const value = payload.external_urls?.spotify;
      const link = value && URL.canParse(value) ? new URL(value) : undefined;
      const url = link?.origin === "https://open.spotify.com" ? link.href : undefined;
      return { id: payload.id, url };
    },
    async append(playlistId, trackIds) {
      const response = await client.post(
        spotifyUrl(`/v1/playlists/${encodeURIComponent(playlistId)}/items`),
        { uris: trackIds.map((id) => `spotify:track:${id}`) },
      );
      assertSpotifyWrite(response, true);
    },
  };
}
