import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { appOrigin, secureCookies } from "@/lib/config";
import { directions, parseDirection, parseTransferIntent, type TransferDirection, type TransferIntent } from "@/lib/direction";
import { AppError } from "@/lib/errors";
import { inSyncBackground, readSyncCookie, withSyncRotation, writeSyncCookie } from "@/lib/sync-credentials";

const spotifyAccounts = "https://accounts.spotify.com";
const stateCookie = "musictransfer-spotify-state";
const sessionCookie = "musictransfer-spotify-session";
const callbackPath = "/api/spotify/callback";
const sessionSeconds = 24 * 60 * 60;
const readScopes = ["playlist-read-private", "playlist-read-collaborative"];
const writeScope = "playlist-modify-private";
const artistReadScope = "user-follow-read";
const artistWriteScope = "user-follow-modify";
const savedReadScope = "user-library-read";
const savedWriteScope = "user-library-modify";
const recentScope = "user-read-recently-played";
const topScope = "user-top-read";

function spotifyScopes(direction: TransferDirection, intent: TransferIntent): string[] {
  const isTarget = directions[direction].target === "spotify";
  if (intent === "artists") {
    return [...readScopes, artistReadScope, ...(isTarget ? [artistWriteScope] : [])];
  }
  if (intent === "saved-songs") {
    return isTarget ? [...readScopes, writeScope, savedWriteScope] : [...readScopes, savedReadScope];
  }
  if (intent === "albums") return isTarget ? [...readScopes, savedWriteScope] : [...readScopes, savedReadScope];
  if (!isTarget && intent === "recently-played") return [...readScopes, recentScope];
  if (!isTarget && intent === "top-tracks") return [...readScopes, topScope];
  return isTarget ? [...readScopes, writeScope] : readScopes;
}

function grantedScopes(scope?: string): string[] {
  return scope?.split(/\s+/) ?? [];
}

interface SpotifyTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

interface SpotifySession {
  userId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
  canWrite?: boolean;
  canReadArtists?: boolean;
  canFollowArtists?: boolean;
  canReadSavedSongs?: boolean;
  canSaveSongs?: boolean;
  canReadRecentTracks?: boolean;
  canReadTopTracks?: boolean;
}

function spotifyCredentials() {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new AppError("Spotify is not configured. Check the server environment variables.", 503);
  }
  return { clientId, clientSecret };
}

function callbackUrl() {
  return new URL(callbackPath, appOrigin()).href;
}

function cookieOptions(path: string) {
  return { path, httpOnly: true, secure: secureCookies(), sameSite: "lax" as const };
}

function cookieKey() {
  return createHash("sha256")
    .update("musictransfer/spotify-cookie\0")
    .update(spotifyCredentials().clientSecret)
    .digest();
}

async function getSpotifySession(): Promise<SpotifySession | null> {
  const value = await readSyncCookie(sessionCookie);
  if (!value) return null;

  try {
    const [nonce, tag, body] = value.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", cookieKey(), nonce);
    decipher.setAuthTag(tag);
    const session = JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")) as SpotifySession;
    return inSyncBackground() || session.sessionExpiresAt > Date.now() ? session : null;
  } catch {
    return null;
  }
}

async function writeSpotifySession(session: SpotifySession) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cookieKey(), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(session)), cipher.final()]);
  const value = [nonce, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
  if (writeSyncCookie(sessionCookie, value)) return;
  (await cookies()).set(sessionCookie, value, {
    ...cookieOptions("/"),
    expires: new Date(session.sessionExpiresAt),
  });
}

export async function clearSpotifySession() {
  if (writeSyncCookie(sessionCookie, "")) return;
  (await cookies()).set(sessionCookie, "", { ...cookieOptions("/"), maxAge: 0 });
}

export async function getSpotifyConnection() {
  const session = await getSpotifySession();
  return session ? {
    userId: session.userId,
    canWrite: session.canWrite === true,
    canReadArtists: session.canReadArtists === true,
    canFollowArtists: session.canFollowArtists === true,
    canReadSavedSongs: session.canReadSavedSongs === true,
    canSaveSongs: session.canSaveSongs === true,
    canReadRecentTracks: session.canReadRecentTracks === true,
    canReadTopTracks: session.canReadTopTracks === true,
  } : null;
}

export async function requireSpotifySession() {
  const session = await getSpotifySession();
  if (!session) throw new AppError("Connect Spotify first.", 401);
  return session;
}

export async function startSpotifyAuthorization(direction: TransferDirection, intent: TransferIntent = "playlists") {
  const { clientId } = spotifyCredentials();
  const existing = await getSpotifySession();
  const scopes = new Set(spotifyScopes(direction, intent));
  if (existing?.canWrite) scopes.add(writeScope);
  if (existing?.canReadArtists) scopes.add(artistReadScope);
  if (existing?.canFollowArtists) scopes.add(artistWriteScope);
  if (existing?.canReadSavedSongs) scopes.add(savedReadScope);
  if (existing?.canSaveSongs) scopes.add(savedWriteScope);
  if (existing?.canReadRecentTracks) scopes.add(recentScope);
  if (existing?.canReadTopTracks) scopes.add(topScope);
  const state = `${randomBytes(32).toString("base64url")}.${direction}.${intent}`;
  (await cookies()).set(stateCookie, state, { ...cookieOptions(callbackPath), maxAge: 10 * 60 });

  const url = new URL("/authorize", spotifyAccounts);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    scope: [...scopes].join(" "),
    redirect_uri: callbackUrl(),
    state,
  }).toString();
  return url;
}

export async function consumeSpotifyState(state: string | null) {
  const jar = await cookies();
  const storedState = jar.get(stateCookie)?.value;
  jar.set(stateCookie, "", { ...cookieOptions(callbackPath), maxAge: 0 });
  if (!state || !storedState) return;

  const expected = Buffer.from(storedState);
  const actual = Buffer.from(state);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
  const [, storedDirection, storedIntent] = storedState.split(".");
  const direction = parseDirection(storedDirection);
  if (!direction) return;
  const intent = parseTransferIntent(storedIntent);
  return { direction, intent };
}

async function requestSpotifyToken(params: URLSearchParams): Promise<SpotifyTokenResponse> {
  const { clientId, clientSecret } = spotifyCredentials();
  let response: Response;
  try {
    response = await fetch(new URL("/api/token", spotifyAccounts), {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("Spotify could not be reached. Try again.", 502);
  }

  if (response.status === 400 && params.get("grant_type") === "refresh_token") {
    await clearSpotifySession();
    throw new AppError("The Spotify connection has expired. Reconnect Spotify.", 401);
  }
  if (!response.ok) throw new AppError("Spotify could not complete the connection. Try again.", 502);

  const token = (await response.json().catch(() => null)) as SpotifyTokenResponse | null;
  if (!token || typeof token.access_token !== "string" || !token.access_token
    || !Number.isFinite(token.expires_in) || token.expires_in <= 0) {
    throw new AppError("Spotify returned an unexpected response during connection.", 502);
  }
  return token;
}

export async function exchangeSpotifyCode(code: string, direction: TransferDirection, intent: TransferIntent = "playlists") {
  const token = await requestSpotifyToken(new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl(),
  }));
  const granted = grantedScopes(token.scope);
  if (!spotifyScopes(direction, intent).every((scope) => granted.includes(scope))) {
    throw new AppError("Spotify did not grant the permissions required for the transfer.", 403);
  }
  if (!token.refresh_token) throw new AppError("Spotify returned an unexpected response during connection.", 502);
  return { ...token, refresh_token: token.refresh_token };
}

export async function saveSpotifyConnection(
  token: SpotifyTokenResponse & { refresh_token: string },
  userId: string,
) {
  const now = Date.now();
  const scopes = grantedScopes(token.scope);
  await writeSpotifySession({
    userId,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    accessExpiresAt: now + token.expires_in * 1000,
    sessionExpiresAt: now + sessionSeconds * 1000,
    canWrite: scopes.includes(writeScope),
    canReadArtists: scopes.includes(artistReadScope),
    canFollowArtists: scopes.includes(artistWriteScope),
    canReadSavedSongs: scopes.includes(savedReadScope),
    canSaveSongs: scopes.includes(savedWriteScope),
    canReadRecentTracks: scopes.includes(recentScope),
    canReadTopTracks: scopes.includes(topScope),
  });
}

export async function refreshSpotifySession(session: SpotifySession) {
  return withSyncRotation(sessionCookie, async () => {
    const current = await getSpotifySession();
    if (!current) throw new AppError("The connection has expired. Reconnect the service.", 401);
    if (current.accessToken !== session.accessToken) return current;
    const token = await requestSpotifyToken(new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: session.refreshToken,
    }));
    const scopes = token.scope === undefined ? undefined : grantedScopes(token.scope);
    const refreshed = {
      ...session,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? session.refreshToken,
      accessExpiresAt: Date.now() + token.expires_in * 1000,
      canWrite: scopes ? scopes.includes(writeScope) : session.canWrite,
      canReadArtists: scopes ? scopes.includes(artistReadScope) : session.canReadArtists,
      canFollowArtists: scopes ? scopes.includes(artistWriteScope) : session.canFollowArtists,
      canReadSavedSongs: scopes ? scopes.includes(savedReadScope) : session.canReadSavedSongs,
      canSaveSongs: scopes ? scopes.includes(savedWriteScope) : session.canSaveSongs,
      canReadRecentTracks: scopes ? scopes.includes(recentScope) : session.canReadRecentTracks,
      canReadTopTracks: scopes ? scopes.includes(topScope) : session.canReadTopTracks,
    };
    await writeSpotifySession(refreshed);
    return refreshed;
  });
}
