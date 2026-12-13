import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { appOrigin, secureCookies } from "@/lib/config";
import { directions, parseDirection, parseTransferIntent, type TransferDirection, type TransferIntent } from "@/lib/direction";
import { AppError } from "@/lib/errors";
import { inSyncBackground, readSyncCookie, withSyncRotation, writeSyncCookie } from "@/lib/sync-credentials";

const authorizeUrl = "https://accounts.google.com/o/oauth2/v2/auth";
const tokenUrl = "https://oauth2.googleapis.com/token";
const callbackPath = "/api/youtube/callback";
const stateCookie = "musictransfer-youtube-state";
const sessionCookie = "musictransfer-youtube-session";
const readScope = "https://www.googleapis.com/auth/youtube.readonly";
const writeScope = "https://www.googleapis.com/auth/youtube.force-ssl";
const fullScope = "https://www.googleapis.com/auth/youtube";
const sessionLifetimeMs = 24 * 60 * 60 * 1000;

interface YouTubeTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

interface YouTubeSession {
  userId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
  canWrite: boolean;
}

function credentials() {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new AppError("YouTube Music is not configured. Check the server environment variables.", 503);
  }
  return { clientId, clientSecret };
}

function wantsWrite(direction: TransferDirection): boolean {
  return directions[direction].target === "youtube";
}

function tokenCanWrite(scope?: string): boolean {
  const scopes = scope?.split(/\s+/) ?? [];
  return scopes.includes(writeScope) || scopes.includes(fullScope);
}

function callbackUrl(): string {
  return new URL(callbackPath, appOrigin()).href;
}

function cookieOptions(path: string) {
  return { path, httpOnly: true, secure: secureCookies(), sameSite: "lax" as const };
}

function cookieKey() {
  return createHash("sha256").update("musictransfer/youtube-cookie\0").update(credentials().clientSecret).digest();
}

async function getYouTubeSession(): Promise<YouTubeSession | null> {
  const value = await readSyncCookie(sessionCookie);
  if (!value) return null;
  try {
    const [nonce, tag, body] = value.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", cookieKey(), nonce);
    decipher.setAuthTag(tag);
    const session = JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")) as YouTubeSession;
    return inSyncBackground() || session.sessionExpiresAt > Date.now() ? session : null;
  } catch {
    return null;
  }
}

async function writeYouTubeSession(session: YouTubeSession) {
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

export async function clearYouTubeSession(): Promise<void> {
  if (writeSyncCookie(sessionCookie, "")) return;
  (await cookies()).set(sessionCookie, "", { ...cookieOptions("/"), maxAge: 0 });
}

export async function getYouTubeConnection() {
  const session = await getYouTubeSession();
  return session ? { userId: session.userId, canWrite: session.canWrite } : null;
}

export async function requireYouTubeSession(): Promise<YouTubeSession> {
  const session = await getYouTubeSession();
  if (!session) throw new AppError("Connect YouTube Music first.", 401);
  return session;
}

export async function startYouTubeAuthorization(direction: TransferDirection, intent: TransferIntent = "playlists") {
  const { clientId } = credentials();
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  (await cookies()).set(stateCookie, [state, direction, verifier, intent].join("."), {
    ...cookieOptions(callbackPath), maxAge: 600,
  });

  const url = new URL(authorizeUrl);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: callbackUrl(),
    scope: wantsWrite(direction) ? writeScope : readScope,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
  }).toString();
  return url;
}

export async function consumeYouTubeState(state: string | null) {
  const jar = await cookies();
  const stored = jar.get(stateCookie)?.value;
  jar.set(stateCookie, "", { ...cookieOptions(callbackPath), maxAge: 0 });
  if (!state || !stored) return;
  const [expectedState, savedDirection, verifier, savedIntent] = stored.split(".");
  const expected = Buffer.from(expectedState);
  const actual = Buffer.from(state);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
  const direction = parseDirection(savedDirection);
  if (!direction || !verifier || !/^[A-Za-z0-9_-]{43}$/.test(verifier)) return;
  return { direction, verifier, intent: parseTransferIntent(savedIntent) ?? "playlists" };
}

async function requestToken(params: URLSearchParams): Promise<YouTubeTokenResponse> {
  const { clientId, clientSecret } = credentials();
  params.set("client_id", clientId);
  params.set("client_secret", clientSecret);
  let response: Response;
  try {
    response = await fetch(tokenUrl, {
      method: "POST",
      body: params,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("Google could not be reached. Try again.", 502);
  }

  const token = (await response.json().catch(() => null)) as (YouTubeTokenResponse & { error?: string }) | null;
  if (params.get("grant_type") === "refresh_token" && token?.error === "invalid_grant") {
    await clearYouTubeSession();
    throw new AppError("The YouTube Music connection has expired. Reconnect the service.", 401);
  }
  if (!response.ok || !token || typeof token.access_token !== "string" || !token.access_token
    || !Number.isFinite(token.expires_in) || token.expires_in <= 0) {
    throw new AppError("Google could not complete the connection. Try again.", 502);
  }
  return token;
}

export async function exchangeYouTubeCode(code: string, direction: TransferDirection, verifier: string) {
  const token = await requestToken(new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl(),
    code_verifier: verifier,
  }));
  const canWrite = tokenCanWrite(token.scope);
  if (wantsWrite(direction) ? !canWrite : !canWrite && !token.scope?.split(/\s+/).includes(readScope)) {
    throw new AppError("Google did not grant the permissions required by YouTube Music.", 403);
  }
  if (typeof token.refresh_token !== "string" || !token.refresh_token) {
    throw new AppError("Google did not return a refresh token. Reconnect YouTube Music.", 502);
  }
  return { ...token, refresh_token: token.refresh_token };
}

export async function saveYouTubeConnection(token: YouTubeTokenResponse & { refresh_token: string }, userId: string) {
  const now = Date.now();
  await writeYouTubeSession({
    userId,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    accessExpiresAt: now + token.expires_in * 1000,
    sessionExpiresAt: now + sessionLifetimeMs,
    canWrite: tokenCanWrite(token.scope),
  });
}

export async function refreshYouTubeSession(session: YouTubeSession): Promise<YouTubeSession> {
  return withSyncRotation(sessionCookie, async () => {
    const current = await getYouTubeSession();
    if (!current) throw new AppError("The connection has expired. Reconnect the service.", 401);
    if (current.accessToken !== session.accessToken) return current;
    const token = await requestToken(new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: session.refreshToken,
    }));
    const updated = {
      ...session,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? session.refreshToken,
      accessExpiresAt: Date.now() + token.expires_in * 1000,
      canWrite: token.scope === undefined ? session.canWrite : tokenCanWrite(token.scope),
    };
    await writeYouTubeSession(updated);
    return updated;
  });
}
