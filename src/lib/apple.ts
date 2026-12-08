import { createPrivateKey, sign } from "node:crypto";
import { AppError } from "@/lib/errors";
import type { Track } from "@/lib/types";

const appleApi = "https://api.music.apple.com/v1";

type AppleSong = {
  id: string;
  attributes?: {
    name: string;
    artistName: string;
    albumName?: string;
    durationInMillis?: number;
    isrc?: string;
  };
};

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
  body?: object,
  addingTrack = false,
): Promise<Response> {
  const headers = new Headers({
    Authorization: `Bearer ${getAppleDeveloperToken()}`,
    Accept: "application/json",
  });
  if (musicUserToken) headers.set("Music-User-Token", musicUserToken);
  if (body) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`${appleApi}${path}`, {
      method: body ? "POST" : "GET",
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("Apple Music svarade inte. Kontrollera biblioteket om kopieringen redan har startat.", 502);
  }

  if (response.status === 401 || response.status === 403) {
    throw new AppError(
      musicUserToken
        ? "Apple Music nekade åtkomst. Anslut Apple Music igen och kontrollera att abonnemanget är aktivt."
        : "Apple Music nekade katalogåtkomst. Kontrollera utvecklaruppgifterna för MusicKit.",
      musicUserToken ? 403 : 502,
    );
  }
  if (response.status === 429) {
    throw new AppError("Apple Music begränsar antalet anrop just nu. Försök igen om en stund.", 429);
  }
  if (addingTrack && [400, 404, 409, 422].includes(response.status)) {
    throw new AppError("Apple Music kunde inte lägga till den här låten.", 422);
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

function toTracks(songs: AppleSong[]): Track[] {
  return songs.flatMap(({ id, attributes }) => {
    if (!attributes?.name || !attributes.artistName) return [];
    return [{
      id,
      title: attributes.name,
      artist: attributes.artistName,
      durationMs: attributes.durationInMillis ?? null,
      ...(attributes.isrc ? { isrc: attributes.isrc } : {}),
      ...(attributes.albumName ? { album: attributes.albumName } : {}),
    }];
  });
}

export async function findAppleTracksByIsrc(storefront: string, isrc: string): Promise<Track[]> {
  const params = new URLSearchParams({ "filter[isrc]": isrc });
  const response = await appleRequest(`/catalog/${encodeURIComponent(storefront)}/songs?${params}`);
  const payload = await appleJson<{ data?: AppleSong[] }>(response);
  return toTracks(payload.data ?? []);
}

export async function searchAppleTracks(storefront: string, track: Track): Promise<Track[]> {
  const params = new URLSearchParams({
    term: `${track.title} ${track.artist}`,
    types: "songs",
    limit: "10",
  });
  const response = await appleRequest(`/catalog/${encodeURIComponent(storefront)}/search?${params}`);
  const payload = await appleJson<{ results?: { songs?: { data?: AppleSong[] } } }>(response);
  return toTracks(payload.results?.songs?.data ?? []);
}

function playlistUrl(value: string | undefined): string | undefined {
  if (!value || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === "https:" && ["music.apple.com", "geo.music.apple.com"].includes(url.hostname)) {
    return url.href;
  }
  return undefined;
}

export async function createApplePlaylist(token: string, name: string): Promise<{ id: string; url?: string }> {
  const response = await appleRequest("/me/library/playlists", token, {
    attributes: { name },
  });
  const payload = await appleJson<{ data?: { id: string; attributes?: { url?: string } }[] }>(response);
  const playlist = payload.data?.[0];
  if (!playlist?.id) {
    throw new AppError("Apple Music bekräftade inte att spellistan skapades. Kontrollera biblioteket innan du försöker igen.", 502);
  }
  const url = playlistUrl(playlist.attributes?.url);
  return { id: playlist.id, ...(url ? { url } : {}) };
}

export async function addApplePlaylistTracks(token: string, playlistId: string, trackIds: string[]): Promise<void> {
  if (trackIds.length === 0) return;
  await appleRequest(`/me/library/playlists/${encodeURIComponent(playlistId)}/tracks`, token, {
    data: trackIds.map((id) => ({ id, type: "songs" })),
  }, true);
}
