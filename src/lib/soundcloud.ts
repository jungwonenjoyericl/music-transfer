import type { Artist } from "@/lib/artist-types";
import { AppError } from "@/lib/errors";
import type { LookupTarget } from "@/lib/preview";
import { providerHttpsUrl } from "@/lib/provider-url";
import {
  clearSoundCloudSession,
  refreshSoundCloudSession,
  requireSoundCloudSession,
} from "@/lib/soundcloud-auth";
import { rateLimitRetryAt, WriteRejected, type TransferTarget } from "@/lib/transfer";
import type { Track } from "@/lib/types";
import type { SourcePlaylist, SourceTrack } from "@/lib/workflow-types";

const apiOrigin = "https://api.soundcloud.com";
const allAccess = "playable,preview,blocked";
const trackUrn = /^soundcloud:tracks:[0-9]+$/;
const playlistUrn = /^soundcloud:playlists:[0-9]+$/;
const userUrn = /^soundcloud:users:[0-9]+$/;

interface SoundCloudUser {
  urn?: string;
  username?: string;
  permalink_url?: string;
  avatar_url?: string;
}

interface SoundCloudTrack {
  urn?: string;
  title?: string;
  metadata_artist?: string | null;
  user?: SoundCloudUser;
  duration?: number;
  isrc?: string | null;
  access?: "playable" | "preview" | "blocked" | null;
  streamable?: boolean;
  user_favorite?: boolean;
  sharing?: "public" | "private";
  embeddable_by?: string;
  permalink_url?: string;
}

interface SoundCloudPlaylist {
  urn?: string;
  title?: string;
  description?: string | null;
  artwork_url?: string | null;
  user?: SoundCloudUser;
  user_urn?: string;
  sharing?: "public" | "private";
  permalink_url?: string;
  track_count?: number;
}

interface SoundCloudPage<T> {
  collection: T[];
  next_href?: string | null;
}

interface Write {
  method: "POST" | "PUT";
  body?: object;
}

function apiUrl(path: string, search: Record<string, string> = {}) {
  const url = new URL(path, apiOrigin);
  url.search = new URLSearchParams(search).toString();
  return url;
}

async function soundCloudRequest(url: URL, accessToken: string, write?: Write): Promise<Response> {
  try {
    return await fetch(url, {
      headers: {
        Authorization: `OAuth ${accessToken}`,
        Accept: "application/json",
        ...(write?.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(write ? { method: write.method, ...(write.body ? { body: JSON.stringify(write.body) } : {}) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError(write
      ? "SoundCloud did not confirm the change. Check the result on SoundCloud."
      : "SoundCloud could not be reached. Try again.", 502);
  }
}

async function readSoundCloudResponse<T>(response: Response, write?: Write): Promise<T> {
  if (write?.method === "POST" && !write.body && [400, 404, 422].includes(response.status)) {
    throw new WriteRejected("SoundCloud could not like this track.", 422);
  }
  let message: string;
  switch (response.status) {
    case 401:
      message = "The SoundCloud connection has expired. Reconnect SoundCloud.";
      break;
    case 403:
      message = "SoundCloud denied access to the content.";
      break;
    case 404:
      message = "SoundCloud could not find the content.";
      break;
    case 429:
      throw new WriteRejected("SoundCloud is rate limiting requests.", 429, rateLimitRetryAt(response));
    default:
      if (write?.method === "PUT" && (response.status === 400 || response.status === 422)) {
        const message = write.body
          ? "SoundCloud could not add this track."
          : "SoundCloud could not follow this profile.";
        throw new WriteRejected(message, 422);
      }
      if (!response.ok) throw new AppError("SoundCloud could not complete the request. Try again.", 502);
      if (write && !write.body) return undefined as T;
      try {
        return await response.json() as T;
      } catch {
        throw new AppError("SoundCloud returned an unexpected response.", 502);
      }
  }
  if (write) throw new WriteRejected(message, response.status);
  throw new AppError(message, response.status);
}

export async function verifySoundCloudAccount(accessToken: string): Promise<string> {
  const user = await readSoundCloudResponse<SoundCloudUser>(await soundCloudRequest(apiUrl("/me"), accessToken));
  if (!user.urn || !userUrn.test(user.urn)) throw new AppError("SoundCloud could not identify the connected account.", 502);
  return user.urn;
}

async function createSoundCloudClient() {
  let session = await requireSoundCloudSession();
  let refreshing: Promise<void> | undefined;

  function refresh() {
    refreshing ??= refreshSoundCloudSession(session).then((updated) => {
      session = updated;
    }).finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function request<T>(url: URL, write?: Write): Promise<T> {
    async function refreshBeforeRequest() {
      try {
        await refresh();
      } catch (error) {
        if (write && error instanceof AppError) {
          const retryAt = error.status === 401 ? undefined : Date.now() + 5000;
          throw new WriteRejected(error.message, error.status, retryAt);
        }
        throw error;
      }
    }

    if (session.accessExpiresAt <= Date.now() + 30_000) await refreshBeforeRequest();
    const accessToken = session.accessToken;
    let response = await soundCloudRequest(url, accessToken, write);
    if (response.status === 401) {
      if (session.accessToken === accessToken) await refreshBeforeRequest();
      response = await soundCloudRequest(url, session.accessToken, write);
      if (response.status === 401) await clearSoundCloudSession();
    }
    return readSoundCloudResponse<T>(response, write);
  }

  return { userId: session.userId, request };
}

type SoundCloudClient = Awaited<ReturnType<typeof createSoundCloudClient>>;

async function* soundCloudPages<T>(client: SoundCloudClient, first: URL, legacyPageSize?: number) {
  let next: URL | undefined = first;
  const visited = new Set<string>();
  while (next) {
    if (next.origin !== apiOrigin || next.pathname !== first.pathname || next.username || next.password || visited.has(next.href)) {
      throw new AppError("SoundCloud returned an invalid pagination link.", 502);
    }
    visited.add(next.href);
    const page: SoundCloudPage<T> | T[] = await client.request<SoundCloudPage<T> | T[]>(next);
    if (Array.isArray(page)) {
      yield page;
      if (!legacyPageSize || page.length < legacyPageSize) return;
      const offset = Number(next.searchParams.get("offset") ?? 0);
      next.searchParams.set("offset", String(offset + page.length));
      continue;
    }
    if (!Array.isArray(page?.collection)) throw new AppError("SoundCloud returned an unexpected library response.", 502);
    yield page.collection;
    next = page.next_href ? new URL(page.next_href, next) : undefined;
  }
}

function soundCloudLink(value: string | undefined) {
  const url = providerHttpsUrl(value, ["soundcloud.com", "www.soundcloud.com"]);
  if (!url) return;
  const { search, hash } = new URL(url);
  if (!search && !hash) return url;
}

function toArtist(user: SoundCloudUser | null): Artist | undefined {
  const name = user?.username?.trim();
  if (!user?.urn || !userUrn.test(user.urn) || !name) return;
  return {
    id: user.urn,
    name,
    url: soundCloudLink(user.permalink_url),
    artworkUrl: providerHttpsUrl(user.avatar_url, ["i1.sndcdn.com", "a1.sndcdn.com"]),
  };
}

export async function getSoundCloudFollowedArtists(): Promise<Artist[]> {
  const client = await createSoundCloudClient();
  const pageSize = 200;
  const found = new Map<string, Artist>();
  const first = apiUrl("/me/followings", { limit: String(pageSize), linked_partitioning: "true" });
  for await (const page of soundCloudPages<SoundCloudUser | null>(client, first, pageSize)) {
    const previousCount = found.size;
    for (const user of page) {
      const artist = toArtist(user);
      if (artist) found.set(artist.id, artist);
    }
    if (page.length >= pageSize && found.size === previousCount) {
      throw new AppError("SoundCloud repeated the same page of followed profiles.", 502);
    }
  }
  return [...found.values()];
}

export async function soundCloudArtistSearch() {
  const client = await createSoundCloudClient();
  return async (query: string): Promise<Artist[]> => {
    const first = apiUrl("/users", { q: query, limit: "10", linked_partitioning: "true" });
    for await (const page of soundCloudPages<SoundCloudUser | null>(client, first)) {
      return page.flatMap((user) => {
        const artist = toArtist(user);
        return artist && artist.id !== client.userId ? [artist] : [];
      });
    }
    return [];
  };
}

export async function followSoundCloudArtist(id: string): Promise<void> {
  if (!userUrn.test(id)) throw new WriteRejected("The SoundCloud profile ID is invalid.", 422);
  const client = await createSoundCloudClient();
  if (id === client.userId) throw new WriteRejected("You cannot follow your own SoundCloud profile.", 422);
  await client.request<void>(apiUrl(`/me/followings/${id}`), { method: "PUT" });
}

function toPlaylist(playlist: SoundCloudPlaylist): SourcePlaylist | undefined {
  if (!playlist.urn || !playlistUrn.test(playlist.urn) || !playlist.title) return;
  return {
    id: playlist.urn,
    name: playlist.title,
    description: playlist.description ?? undefined,
    owner: playlist.user?.username,
    trackCount: playlist.track_count,
    artworkUrl: providerHttpsUrl(playlist.artwork_url, ["i1.sndcdn.com"]),
  };
}

function toTrack(item: SoundCloudTrack | null): Track | undefined {
  const artist = item?.metadata_artist?.trim() || item?.user?.username?.trim();
  if (!item?.urn || !trackUrn.test(item.urn) || !item.title || !artist) return;
  return {
    id: item.urn,
    title: item.title,
    artist,
    durationMs: item.duration ?? null,
    isrc: item.isrc ?? undefined,
    providerUrl: item.sharing === "public" ? soundCloudLink(item.permalink_url) : undefined,
    embeddable: item.embeddable_by === "none" || item.embeddable_by === "me" ? false : undefined,
  };
}

function toSourceTrack(item: SoundCloudTrack | null, position: number): SourceTrack {
  const track = toTrack(item);
  if (track) return { track };
  return {
    track: {
      id: item?.urn ?? `soundcloud-unavailable-${position}`,
      title: item?.title || "Unavailable track",
      artist: item?.user?.username ?? "",
      durationMs: item?.duration ?? null,
    },
    unavailable: true,
  };
}

export async function getSoundCloudLikedTracks(): Promise<SourceTrack[]> {
  const client = await createSoundCloudClient();
  const tracks: SourceTrack[] = [];
  const first = apiUrl("/me/likes/tracks", { linked_partitioning: "true", access: allAccess, limit: "50" });
  for await (const page of soundCloudPages<SoundCloudTrack | null>(client, first, 50)) {
    for (const item of page) tracks.push(toSourceTrack(item, tracks.length));
  }
  return tracks;
}

export async function likeSoundCloudTrack(trackId: string): Promise<void | { alreadyPresent: number }> {
  if (!trackUrn.test(trackId)) throw new WriteRejected("SoundCloud could not identify the track.", 422);
  const client = await createSoundCloudClient();
  try {
    await client.request(apiUrl(`/likes/tracks/${trackId}`), { method: "POST" });
  } catch (error) {
    if (error instanceof WriteRejected && error.status === 422) {
      const current = await client.request<SoundCloudTrack>(apiUrl(`/tracks/${trackId}`)).catch(() => undefined);
      if (current?.user_favorite === true) return { alreadyPresent: 1 };
    }
    throw error;
  }
}

export async function getSoundCloudPlaylists(): Promise<SourcePlaylist[]> {
  const client = await createSoundCloudClient();
  const playlists: SourcePlaylist[] = [];
  const first = apiUrl("/me/playlists", { show_tracks: "false", linked_partitioning: "true", limit: "50" });
  for await (const page of soundCloudPages<SoundCloudPlaylist>(client, first)) {
    for (const resource of page) {
      const playlist = toPlaylist(resource);
      if (playlist) playlists.push(playlist);
    }
  }
  return playlists;
}

async function ownedPlaylist(client: SoundCloudClient, playlistId: string): Promise<SoundCloudPlaylist> {
  const resource = await client.request<SoundCloudPlaylist>(apiUrl(`/playlists/${playlistId}`, {
    show_tracks: "false",
    access: allAccess,
  }));
  if ((resource.user_urn ?? resource.user?.urn) !== client.userId) {
    throw new AppError("Choose a SoundCloud playlist you own.", 403);
  }
  return resource;
}

function getPlaylistTracks(client: SoundCloudClient, playlistId: string) {
  const first = apiUrl(`/playlists/${playlistId}/tracks`, { linked_partitioning: "true", access: allAccess });
  return soundCloudPages<SoundCloudTrack | null>(client, first);
}

export async function readSoundCloudPlaylist(playlistId: string) {
  if (!playlistUrn.test(playlistId)) throw new AppError("The SoundCloud playlist ID is invalid.");
  const client = await createSoundCloudClient();
  const playlist = toPlaylist(await ownedPlaylist(client, playlistId));
  if (!playlist) throw new AppError("SoundCloud returned an unexpected playlist response.", 502);

  const tracks: SourceTrack[] = [];
  for await (const page of getPlaylistTracks(client, playlistId)) {
    for (const item of page) tracks.push(toSourceTrack(item, tracks.length));
  }
  return { playlist, tracks };
}

export async function soundCloudLookupTarget(): Promise<LookupTarget> {
  const client = await createSoundCloudClient();
  return {
    // SoundCloud's search endpoint does not expose a dedicated ISRC filter.
    async byIsrc() { return []; },
    async search(query) {
      const url = apiUrl("/tracks", { q: query, limit: "10", access: "playable,preview", linked_partitioning: "true" });
      for await (const page of soundCloudPages<SoundCloudTrack | null>(client, url)) {
        return page.flatMap((item) => item?.access !== "blocked" && item?.streamable !== false ? toTrack(item) ?? [] : []);
      }
      return [];
    },
  };
}

export async function soundCloudTransferTarget(): Promise<TransferTarget> {
  const client = await createSoundCloudClient();
  return {
    async create(name) {
      const resource = await client.request<SoundCloudPlaylist>(apiUrl("/playlists"), {
        method: "POST",
        body: { playlist: { title: name, sharing: "private" } },
      });
      if (!resource.urn || !playlistUrn.test(resource.urn)) {
        throw new AppError("SoundCloud did not confirm that the playlist was created.", 502);
      }
      return { id: resource.urn, url: soundCloudLink(resource.permalink_url) };
    },
    async append(playlistId, trackIds) {
      if (!playlistUrn.test(playlistId) || !trackIds.every((id) => trackUrn.test(id))) {
        throw new WriteRejected("SoundCloud received an invalid track or playlist ID.", 422);
      }

      // The API replaces the whole track list. Read a complete copy before writing only to the new playlist.
      const existing: string[] = [];
      try {
        const resource = await ownedPlaylist(client, playlistId);
        if (resource.sharing !== "private") throw new AppError("The destination must be the private playlist used by this transfer.", 409);
        for await (const page of getPlaylistTracks(client, playlistId)) {
          for (const item of page) {
            if (!item?.urn || !trackUrn.test(item.urn)) throw new AppError("SoundCloud could not read all the existing tracks.", 409);
            existing.push(item.urn);
          }
        }
        if (typeof resource.track_count === "number" && resource.track_count !== existing.length) {
          throw new AppError("The SoundCloud playlist changed while it was being read.", 409);
        }
      } catch (error) {
        if (error instanceof WriteRejected) throw error;
        if (error instanceof AppError) {
          const retryAt = error.status >= 500 ? Date.now() + 5000 : undefined;
          throw new WriteRejected(error.message, error.status, retryAt);
        }
        throw error;
      }

      const tracks = [...existing, ...trackIds].map((urn) => ({ urn }));
      const resource = await client.request<SoundCloudPlaylist>(apiUrl(`/playlists/${playlistId}`), {
        method: "PUT",
        body: { playlist: { tracks } },
      });
      if (typeof resource.track_count === "number" && resource.track_count !== tracks.length) {
        throw new AppError("SoundCloud did not confirm all the tracks sent.", 502);
      }
    },
  };
}
