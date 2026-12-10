import type { Artist } from "@/lib/artist-types";
import { AppError } from "@/lib/errors";
import { normalizeText } from "@/lib/matching";
import type { LookupTarget } from "@/lib/preview";
import { providerHttpsUrl } from "@/lib/provider-url";
import { rateLimitRetryAt, WriteRejected, type TransferTarget } from "@/lib/transfer";
import type { Track } from "@/lib/types";
import type { SourcePlaylist, SourceTrack } from "@/lib/workflow-types";
import { clearYouTubeSession, refreshYouTubeSession, requireYouTubeSession } from "@/lib/youtube-auth";

const apiBase = "https://youtube.googleapis.com/youtube/v3/";
const musicCategory = "10";
const musicTopic = "/m/04rlf";
const maxPageSize = "50";
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const channelIdPattern = /^UC[A-Za-z0-9_-]{22}$/;
const playlistIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

interface YouTubePage<T> {
  items?: T[];
  nextPageToken?: string;
}

interface Playlist {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    channelId?: string;
    channelTitle?: string;
    thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
  };
  contentDetails?: { itemCount?: number };
}

interface PlaylistItem {
  snippet?: { title?: string; position?: number; videoOwnerChannelTitle?: string };
  contentDetails?: { videoId?: string };
}

interface Video {
  id: string;
  snippet?: { title?: string; channelTitle?: string; categoryId?: string; liveBroadcastContent?: string };
  contentDetails?: { duration?: string };
  status?: { embeddable?: boolean; uploadStatus?: string };
}

interface ChannelSnippet {
  title?: string;
  thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
}

interface Subscription {
  snippet?: ChannelSnippet & { resourceId?: { kind?: string; channelId?: string } };
}

type Resource = "channels" | "playlists" | "playlistItems" | "search" | "subscriptions" | "videos";

class AlreadySubscribed extends Error {}

async function youtubeRequest(
  accessToken: string,
  resource: Resource,
  params: Record<string, string>,
  body?: object,
): Promise<Response> {
  const url = new URL(resource, apiBase);
  url.search = new URLSearchParams(params).toString();
  try {
    return await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    const message = body && resource === "subscriptions"
      ? "YouTube bekräftade inte prenumerationen. Kontrollera kanalen på YouTube."
      : body
      ? "YouTube bekräftade inte skrivningen. Kontrollera spellistan i YouTube Music."
      : "Det gick inte att nå YouTube. Försök igen.";
    throw new AppError(message, 502);
  }
}

async function parseResponse<T>(response: Response, writing = false, resource?: Resource): Promise<T> {
  const payload = await response.json().catch(() => undefined) as
    | (T & { error?: { errors?: { reason?: string }[] } })
    | undefined;
  if (response.ok && payload && typeof payload === "object" && !Array.isArray(payload)) return payload;
  if (response.ok) throw new AppError("YouTube skickade ett oväntat svar.", 502);

  const reasons = payload?.error?.errors?.map(({ reason }) => reason) ?? [];
  const has = (reason: string) => reasons.includes(reason);
  function reject(message: string, status: number, retryAt?: number): never {
    if (writing) throw new WriteRejected(message, status, retryAt);
    throw new AppError(message, status);
  }

  if (has("quotaExceeded") || has("dailyLimitExceeded")) {
    reject("YouTubes API-kvot är förbrukad. Försök igen när kvoten har återställts.", 403);
  }
  if (response.status === 429 || has("rateLimitExceeded") || has("userRateLimitExceeded")) {
    reject("YouTube tar emot för många förfrågningar just nu. Försök igen om en stund.", 429, rateLimitRetryAt(response));
  }
  if (response.status === 401) reject("YouTube Music-anslutningen har upphört. Anslut tjänsten igen.", 401);
  if (has("youtubeSignupRequired")) {
    reject("Det här Google-kontot behöver en YouTube-kanal. Välj ett konto med en kanal.", 403);
  }
  if (writing && resource === "subscriptions") {
    if ((response.status === 400 || response.status === 409) && has("subscriptionDuplicate")) throw new AlreadySubscribed();
    if (response.status === 404 || has("publisherNotFound")) {
      reject("YouTube kunde inte hitta kanalen.", 404);
    }
    if (response.status === 400) reject("YouTube kunde inte lägga till kanalprenumerationen.", 400);
  }
  if (writing && (has("videoNotFound") || has("videoNotAvailable") || has("videoAlreadyInPlaylist"))) {
    reject("YouTube kunde inte lägga till den här låten i spellistan.", 422);
  }
  if (response.status === 403) reject("YouTube nekade åtkomst. Kontrollera kanalens behörigheter.", 403);
  if (response.status === 404) reject("YouTube kunde inte hitta spellistan.", 404);
  if (response.status === 400) {
    reject(has("playlistContainsMaximumNumberOfVideos")
      ? "Målspellistan har nått YouTubes gräns för antal låtar."
      : "YouTube kunde inte hantera begäran för spellistan.", 400);
  }
  throw new AppError("YouTube kunde inte svara just nu. Försök igen.", 502);
}

export async function verifyYouTubeAccount(accessToken: string): Promise<string> {
  const response = await youtubeRequest(accessToken, "channels", { part: "id", mine: "true", maxResults: "1" });
  const result = await parseResponse<YouTubePage<{ id?: string }>>(response);
  const channelId = result.items?.[0]?.id;
  if (!channelId) throw new AppError("Det här Google-kontot behöver en YouTube-kanal. Välj ett konto med en kanal.", 403);
  return channelId;
}

async function youtubeClient() {
  let session = await requireYouTubeSession();
  let refreshing: Promise<void> | undefined;

  function refresh() {
    refreshing ??= refreshYouTubeSession(session).then((next) => {
      session = next;
    }).finally(() => { refreshing = undefined; });
    return refreshing;
  }

  return {
    userId: session.userId,
    async request<T>(resource: Resource, params: Record<string, string>, body?: object) {
      async function refreshBeforeRequest() {
        try {
          await refresh();
        } catch (error) {
          if (body && error instanceof AppError) {
            throw new WriteRejected(error.message, error.status, error.status === 401 ? undefined : Date.now() + 5000);
          }
          throw error;
        }
      }

      function send() {
        if (body && !session.canWrite) {
          const permission = resource === "subscriptions" ? "prenumerera på kanaler" : "skapa spellistor";
          throw new WriteRejected(`Anslut YouTube Music igen och godkänn att appen får ${permission}.`, 403);
        }
        return youtubeRequest(session.accessToken, resource, params, body);
      }

      if (session.accessExpiresAt <= Date.now() + 30_000) await refreshBeforeRequest();
      const lastToken = session.accessToken;
      let response = await send();
      if (response.status === 401) {
        if (session.accessToken === lastToken) await refreshBeforeRequest();
        response = await send();
        if (response.status === 401) await clearYouTubeSession();
      }
      return parseResponse<T>(response, Boolean(body), resource);
    },
  };
}

type YouTubeClient = Awaited<ReturnType<typeof youtubeClient>>;

async function* pages<T>(
  client: YouTubeClient, resource: "playlists" | "playlistItems" | "subscriptions" | "videos", params: Record<string, string>,
) {
  let pageToken: string | undefined;
  const seen = new Set<string>();
  do {
    const page: YouTubePage<T> = await client.request(resource, {
      ...params, maxResults: maxPageSize, ...(pageToken ? { pageToken } : {}),
    });
    yield page.items ?? [];
    pageToken = page.nextPageToken;
    if (pageToken && seen.has(pageToken)) throw new AppError("YouTube skickade en ogiltig paginering.", 502);
    if (pageToken) seen.add(pageToken);
  } while (pageToken);
}

function youtubeChannel(id: string | undefined, snippet: ChannelSnippet | undefined): Artist | undefined {
  const name = snippet?.title?.trim();
  if (!id || !channelIdPattern.test(id) || !name) return;
  const thumbnails = snippet?.thumbnails;
  return {
    id,
    name,
    url: `https://www.youtube.com/channel/${id}`,
    artworkUrl: providerHttpsUrl(thumbnails?.medium?.url ?? thumbnails?.default?.url, [
      "yt3.ggpht.com", "yt3.googleusercontent.com", "i.ytimg.com", "img.youtube.com",
    ]),
  };
}

export async function getYouTubeFollowedArtists(): Promise<Artist[]> {
  const client = await youtubeClient();
  const artists = new Map<string, Artist>();
  for await (const page of pages<Subscription>(client, "subscriptions", {
    part: "snippet",
    mine: "true",
    order: "alphabetical",
  })) {
    for (const { snippet } of page) {
      const channel = youtubeChannel(snippet?.resourceId?.channelId, snippet);
      if (channel) artists.set(channel.id, channel);
    }
  }
  return [...artists.values()];
}

export async function youtubeArtistSearch() {
  const client = await youtubeClient();
  return async (query: string): Promise<Artist[]> => {
    const page = await client.request<YouTubePage<{ id?: { channelId?: string }; snippet?: ChannelSnippet }>>("search", {
      part: "snippet",
      q: query,
      type: "channel",
      topicId: musicTopic,
      maxResults: "10",
    });
    const artists = new Map<string, Artist>();
    for (const { id, snippet } of page.items ?? []) {
      const channel = youtubeChannel(id?.channelId, snippet);
      if (channel && channel.id !== client.userId) artists.set(channel.id, channel);
    }
    return [...artists.values()];
  };
}

export async function followYouTubeArtist(id: string): Promise<void> {
  if (!channelIdPattern.test(id)) throw new WriteRejected("YouTube-kanalens ID är ogiltigt.", 422);
  const client = await youtubeClient();
  try {
    const subscription = await client.request<Subscription>("subscriptions", { part: "snippet" }, {
      snippet: { resourceId: { kind: "youtube#channel", channelId: id } },
    });
    if (subscription.snippet?.resourceId?.channelId !== id) {
      throw new AppError("YouTube bekräftade inte prenumerationen. Kontrollera kanalen på YouTube.", 502);
    }
  } catch (error) {
    if (!(error instanceof AlreadySubscribed)) throw error;
  }
}

function toPlaylist(playlist: Playlist): SourcePlaylist | undefined {
  const { id, snippet, contentDetails } = playlist;
  if (!id || !playlistIdPattern.test(id) || !snippet?.title) return;
  return {
    id,
    name: snippet.title,
    description: snippet.description,
    owner: snippet.channelTitle,
    trackCount: contentDetails?.itemCount,
    artworkUrl: providerHttpsUrl(snippet.thumbnails?.medium?.url ?? snippet.thumbnails?.default?.url, [
      "i.ytimg.com", "img.youtube.com",
    ]),
  };
}

export async function getYouTubePlaylists(): Promise<SourcePlaylist[]> {
  const client = await youtubeClient();
  const playlists: SourcePlaylist[] = [];
  for await (const page of pages<Playlist>(client, "playlists", { part: "snippet,contentDetails", mine: "true" })) {
    for (const resource of page) {
      const playlist = toPlaylist(resource);
      if (playlist) playlists.push(playlist);
    }
  }
  return playlists;
}

function durationMs(duration?: string): number | null {
  const match = duration && /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(duration);
  if (!match) return null;
  const [days, hours, minutes, seconds] = match.slice(1).map((value) => Number(value ?? 0));
  const result = ((days * 24 + hours) * 3600 + minutes * 60 + seconds) * 1000;
  return Number.isFinite(result) && result > 0 ? Math.round(result) : null;
}

function artistName(channelTitle: string): string {
  return channelTitle.replace(/\s+-\s+Topic$/i, "").replace(/(?<=\S)VEVO$/, "").trim();
}

function videoTitle(title: string, artist: string): string {
  const withoutLabel = title.replace(
    /\s*(?:\((?:official music video|official video|official audio|official lyric video|lyric video)\)|\[(?:official music video|official video|official audio|official lyric video|lyric video)\])\s*$/i,
    "",
  ).trim();
  const joined = /^(.+?)\s+[-–—]\s+(.+)$/.exec(withoutLabel);
  return joined && normalizeText(joined[1]) === normalizeText(artist) ? joined[2] : withoutLabel;
}

function toTrack(video: Video): Track | undefined {
  const { snippet, status } = video;
  if (!videoIdPattern.test(video.id) || !snippet?.title || !snippet.channelTitle
    || snippet.categoryId !== musicCategory
    || snippet.liveBroadcastContent === "live" || snippet.liveBroadcastContent === "upcoming"
    || (status?.uploadStatus && status.uploadStatus !== "processed")) return;

  const artist = artistName(snippet.channelTitle);
  const title = videoTitle(snippet.title, artist);
  if (!title || !artist) return;
  return {
    id: video.id,
    title,
    artist,
    durationMs: durationMs(video.contentDetails?.duration),
    providerUrl: `https://music.youtube.com/watch?v=${video.id}`,
    embeddable: status?.embeddable,
  };
}

export async function getYouTubeLikedMusic(): Promise<SourceTrack[]> {
  const client = await youtubeClient();
  const tracks: SourceTrack[] = [];
  for await (const page of pages<Video>(client, "videos", { part: "snippet,contentDetails,status", myRating: "like" })) {
    for (const video of page) {
      const track = toTrack(video);
      if (track) tracks.push({ track });
    }
  }
  return tracks;
}

async function videosById(client: YouTubeClient, ids: string[]): Promise<Map<string, Track>> {
  const unique = [...new Set(ids.filter((id) => videoIdPattern.test(id)))];
  const result = new Map<string, Track>();
  for (let start = 0; start < unique.length; start += 50) {
    const ids = unique.slice(start, start + 50);
    const page = await client.request<YouTubePage<Video>>("videos", {
      part: "snippet,contentDetails,status",
      id: ids.join(","),
    });
    for (const video of page.items ?? []) {
      if (!ids.includes(video.id)) continue;
      const track = toTrack(video);
      if (track) result.set(track.id, track);
    }
  }
  return result;
}

export async function readYouTubePlaylist(playlistId: string): Promise<{ playlist: SourcePlaylist; tracks: SourceTrack[] }> {
  if (!playlistIdPattern.test(playlistId)) throw new AppError("YouTube-spellistans ID är ogiltigt.");
  const client = await youtubeClient();
  const result = await client.request<YouTubePage<Playlist>>("playlists", { part: "snippet,contentDetails", id: playlistId });
  const resource = result.items?.find(({ id }) => id === playlistId);
  const playlist = resource?.snippet?.channelId === client.userId ? toPlaylist(resource) : undefined;
  if (!playlist) throw new AppError("Välj en spellista som du äger på YouTube.", 403);

  const entries: PlaylistItem[] = [];
  for await (const page of pages<PlaylistItem>(client, "playlistItems", { part: "snippet,contentDetails", playlistId })) {
    entries.push(...page);
  }

  const trackIds = entries.flatMap(({ contentDetails }) => contentDetails?.videoId ?? []);
  const videos = await videosById(client, trackIds);
  const ordered = entries.map((entry, index) => ({ entry, position: entry.snippet?.position ?? index }));
  ordered.sort((first, second) => first.position - second.position);
  const tracks = ordered.map(({ entry }, index): SourceTrack => {
    const id = entry.contentDetails?.videoId;
    const track = videos.get(id ?? "");
    if (track) return { track };
    return {
      track: {
        id: id || `youtube-unavailable-${index}`,
        title: entry.snippet?.title || "Otillgänglig låt",
        artist: artistName(entry.snippet?.videoOwnerChannelTitle || ""),
        durationMs: null,
      },
      unavailable: true,
    };
  });

  return { playlist, tracks };
}

export async function youtubeLookupTarget(): Promise<LookupTarget> {
  const client = await youtubeClient();
  return {
    async byIsrc() { return []; },
    async search(query) {
      const page = await client.request<YouTubePage<{ id?: { videoId?: string } }>>("search", {
        part: "snippet",
        q: query,
        type: "video",
        videoCategoryId: musicCategory,
        maxResults: "10",
      });
      const ids = (page.items ?? []).flatMap(({ id }) => id?.videoId ?? []);
      const videos = await videosById(client, ids);
      return [...new Set(ids)].flatMap((id) => videos.get(id) ?? []);
    },
  };
}

export async function youtubeTransferTarget(): Promise<TransferTarget> {
  const client = await youtubeClient();
  return {
    async create(name) {
      const playlist = await client.request<Playlist>("playlists", { part: "snippet,status" }, {
        snippet: { title: name },
        status: { privacyStatus: "private" },
      });
      if (!playlist.id || !playlistIdPattern.test(playlist.id)) {
        throw new AppError("YouTube bekräftade inte att spellistan skapades.", 502);
      }
      return { id: playlist.id, url: `https://music.youtube.com/playlist?list=${playlist.id}` };
    },
    async append(playlistId, trackIds) {
      if (!playlistIdPattern.test(playlistId) || trackIds.length !== 1) {
        throw new WriteRejected("YouTube tar emot en låt åt gången.", 400);
      }
      const [videoId] = trackIds;
      if (!videoIdPattern.test(videoId)) throw new WriteRejected("YouTube kunde inte identifiera låten.", 422);
      await client.request("playlistItems", { part: "snippet" }, {
        snippet: {
          playlistId,
          resourceId: { kind: "youtube#video", videoId },
        },
      });
    },
  };
}
