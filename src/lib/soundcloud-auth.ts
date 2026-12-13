import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { appOrigin, secureCookies } from "@/lib/config";
import { parseDirection, parseTransferIntent, type TransferDirection, type TransferIntent } from "@/lib/direction";
import { AppError } from "@/lib/errors";
import { inSyncBackground, readSyncCookie, withSyncRotation, writeSyncCookie } from "@/lib/sync-credentials";

const accountsOrigin = "https://secure.soundcloud.com";
const callbackPath = "/api/soundcloud/callback";
const stateCookie = "musictransfer-soundcloud-state";
const sessionCookie = "musictransfer-soundcloud-session";
const sessionLifetime = 24 * 60 * 60_000;

interface SoundCloudToken {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

interface SoundCloudSession {
  userId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
}

function credentials() {
  const clientId = process.env.SOUNDCLOUD_CLIENT_ID;
  const clientSecret = process.env.SOUNDCLOUD_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new AppError("SoundCloud is not configured. Check the server environment variables.", 503);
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
  return createHash("sha256").update("musictransfer/soundcloud-cookie\0").update(credentials().clientSecret).digest();
}

async function getSoundCloudSession(): Promise<SoundCloudSession | null> {
  const value = await readSyncCookie(sessionCookie);
  if (!value) return null;
  try {
    const [nonce, tag, body] = value.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", cookieKey(), nonce);
    decipher.setAuthTag(tag);
    const session = JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")) as SoundCloudSession;
    return inSyncBackground() || session.sessionExpiresAt > Date.now() ? session : null;
  } catch {
    return null;
  }
}

async function writeSoundCloudSession(session: SoundCloudSession) {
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

export async function clearSoundCloudSession() {
  if (writeSyncCookie(sessionCookie, "")) return;
  (await cookies()).set(sessionCookie, "", { ...cookieOptions("/"), maxAge: 0 });
}

export async function getSoundCloudConnection() {
  const session = await getSoundCloudSession();
  return session ? { userId: session.userId } : null;
}

export async function requireSoundCloudSession() {
  const session = await getSoundCloudSession();
  if (!session) throw new AppError("Connect SoundCloud first.", 401);
  return session;
}

export async function startSoundCloudAuthorization(direction: TransferDirection, intent: TransferIntent = "playlists") {
  const { clientId } = credentials();
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  (await cookies()).set(stateCookie, `${state}.${verifier}.${direction}.${intent}`, {
    ...cookieOptions(callbackPath),
    maxAge: 10 * 60,
  });

  const url = new URL("/authorize", accountsOrigin);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl(),
    response_type: "code",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
  }).toString();
  return url;
}

export async function consumeSoundCloudState(state: string | null) {
  const jar = await cookies();
  const saved = jar.get(stateCookie)?.value;
  jar.set(stateCookie, "", { ...cookieOptions(callbackPath), maxAge: 0 });
  if (!state || !saved) return;

  const [expectedState, verifier, rawDirection, rawIntent] = saved.split(".");
  const expected = Buffer.from(expectedState);
  const actual = Buffer.from(state);
  const direction = parseDirection(rawDirection);
  const intent = parseTransferIntent(rawIntent);
  if (!direction || !/^[\w-]{43}$/.test(verifier) ||
      actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
  return { direction, verifier, intent };
}

async function requestSoundCloudToken(params: Record<string, string>): Promise<SoundCloudToken> {
  const { clientId, clientSecret } = credentials();
  let response: Response;
  try {
    response = await fetch(new URL("/oauth/token", accountsOrigin), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        ...params,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: callbackUrl(),
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("SoundCloud could not be reached. Try again.", 502);
  }

  if (params.grant_type === "refresh_token" && (response.status === 400 || response.status === 401)) {
    throw new AppError("The SoundCloud connection has expired. Reconnect SoundCloud.", 401);
  }
  if (!response.ok) throw new AppError("SoundCloud could not complete the connection. Try again.", 502);

  const token = (await response.json().catch(() => null)) as SoundCloudToken | null;
  if (!token || typeof token.access_token !== "string" || !token.access_token ||
      typeof token.refresh_token !== "string" || !token.refresh_token ||
      !Number.isFinite(token.expires_in) || token.expires_in <= 0) {
    throw new AppError("SoundCloud returned an unexpected response during connection.", 502);
  }
  return token;
}

export function exchangeSoundCloudCode(code: string, verifier: string) {
  return requestSoundCloudToken({ grant_type: "authorization_code", code, code_verifier: verifier });
}

export async function saveSoundCloudConnection(token: SoundCloudToken, userId: string) {
  const now = Date.now();
  await writeSoundCloudSession({
    userId,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    accessExpiresAt: now + token.expires_in * 1000,
    sessionExpiresAt: now + sessionLifetime,
  });
}

// SoundCloud refresh tokens rotate. Reuse an in-flight rotation for concurrent requests.
const refreshes = new Map<string, Promise<SoundCloudToken>>();

export async function refreshSoundCloudSession(session: SoundCloudSession) {
  return withSyncRotation(sessionCookie, async () => {
    const current = await getSoundCloudSession();
    if (!current) throw new AppError("The connection has expired. Reconnect the service.", 401);
    if (current.accessToken !== session.accessToken) return current;
    const key = createHash("sha256").update(session.refreshToken).digest("hex");
    let pending = refreshes.get(key);
    if (!pending) {
      pending = requestSoundCloudToken({ grant_type: "refresh_token", refresh_token: session.refreshToken });
      refreshes.set(key, pending);
      // Keep a successful rotation briefly while concurrent HTTP responses update the cookie.
      void pending.then(() => {
        setTimeout(() => refreshes.delete(key), 10_000).unref();
      }, () => refreshes.delete(key));
    }

    try {
      const token = await pending;
      const updated = {
        ...session,
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        accessExpiresAt: Date.now() + token.expires_in * 1000,
      };
      await writeSoundCloudSession(updated);
      return updated;
    } catch (error) {
      if (error instanceof AppError && error.status === 401) await clearSoundCloudSession();
      throw error;
    }
  });
}
