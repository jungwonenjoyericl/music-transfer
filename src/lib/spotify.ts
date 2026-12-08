import { AppError } from "@/lib/errors";
import {
  clearSpotifySession,
  refreshSpotifySession,
  requireSpotifySession,
} from "@/lib/spotify-auth";
import type { SpotifyPlaylist, SpotifySourceTrack } from "@/lib/workflow-types";

export { getSpotifyConnection } from "@/lib/spotify-auth";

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

async function spotifyGet(url: URL, accessToken: string): Promise<Response> {
  try {
    return await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("Det gick inte att nå Spotify. Försök igen.", 502);
  }
}

async function readSpotifyResponse<T>(response: Response): Promise<T> {
  if (response.status === 401) throw new AppError("Spotify-anslutningen har upphört. Anslut Spotify igen.", 401);
  if (response.status === 403) {
    throw new AppError("Spotify nekade åtkomst. Kontrollera behörigheten till spellistan och att kontot är tillagt i Spotify-appen.", 403);
  }
  if (response.status === 404) throw new AppError("Spotify kunde inte hitta spellistan eller visa den för ditt konto.", 404);
  if (response.status === 429) throw new AppError("Spotify tar emot för många förfrågningar just nu. Vänta en stund och försök igen.", 429);
  if (!response.ok) throw new AppError("Spotify kunde inte svara just nu. Försök igen.", 502);

  try {
    return (await response.json()) as T;
  } catch {
    throw new AppError("Spotify skickade ett oväntat svar. Försök igen.", 502);
  }
}

export async function verifySpotifyAccount(accessToken: string) {
  const profile = await readSpotifyResponse<{ id?: string }>(
    await spotifyGet(spotifyUrl("/v1/me"), accessToken),
  );
  if (!profile.id) throw new AppError("Spotify kunde inte identifiera det anslutna kontot.", 502);
  return profile.id;
}

async function createSpotifyClient() {
  let session = await requireSpotifySession();

  return {
    userId: session.userId,
    async get<T>(url: URL) {
      if (session.accessExpiresAt <= Date.now() + 30_000) session = await refreshSpotifySession(session);
      let response = await spotifyGet(url, session.accessToken);
      if (response.status === 401) {
        session = await refreshSpotifySession(session);
        response = await spotifyGet(url, session.accessToken);
        if (response.status === 401) await clearSpotifySession();
      }
      return readSpotifyResponse<T>(response);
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

export async function getSpotifyPlaylists(): Promise<SpotifyPlaylist[]> {
  const client = await createSpotifyClient();
  const playlists: SpotifyPlaylist[] = [];
  for await (const page of spotifyPages<SpotifyPlaylistData>(client, spotifyUrl(playlistsPath, { limit: "50" }))) {
    for (const playlist of page) {
      if (!(await canSelectPlaylist(playlist, client))) continue;
      playlists.push(toPlaylist(playlist));
    }
  }
  return playlists;
}

function toPlaylist(playlist: SpotifyPlaylistData): SpotifyPlaylist {
  return {
    id: playlist.id,
    name: playlist.name,
    description: playlist.description ?? undefined,
    owner: playlist.owner?.display_name ?? undefined,
    trackCount: playlist.items?.total ?? playlist.tracks?.total,
    artworkUrl: playlist.images?.[0]?.url,
  };
}

async function findAccessiblePlaylist(client: SpotifyClient, playlistId: string): Promise<SpotifyPlaylist> {
  for await (const page of spotifyPages<SpotifyPlaylistData>(client, spotifyUrl(playlistsPath, { limit: "50" }))) {
    const playlist = page.find((candidate) => candidate.id === playlistId);
    if (playlist && (playlist.owner?.id === client.userId || playlist.collaborative)) return toPlaylist(playlist);
    if (playlist) break;
  }
  throw new AppError("Välj en Spotify-spellista som du äger eller samarbetar på.", 403);
}

function toSourceTrack(entry: SpotifyPlaylistItemData | null, index: number): SpotifySourceTrack {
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
  const tracks: SpotifySourceTrack[] = [];
  for await (const page of spotifyPages<SpotifyPlaylistItemData | null>(client, first)) {
    for (const entry of page) tracks.push(toSourceTrack(entry, tracks.length));
  }
  return { playlist, tracks };
}
