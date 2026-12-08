import { createHash, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { getAppleConnection } from "./apple-session";
import { isDemoMode, secureCookies } from "./config";
import { AppError } from "./errors";
import { getSpotifyConnection } from "./spotify";
import type { SessionStatus } from "./workflow-types";

const demoCookie = "musictransfer-demo";
const browserCookie = "musictransfer-browser";
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: secureCookies(),
  path: "/",
  maxAge: 86_400,
});

export async function sessionStatus(): Promise<SessionStatus> {
  if (isDemoMode()) {
    const jar = await cookies();
    const connected = jar.get(demoCookie)?.value.split(",") ?? [];
    return { demo: true, spotifyConnected: connected.includes("spotify"), appleConnected: connected.includes("apple") };
  }

  const [spotifyConnected, apple] = await Promise.all([getSpotifyConnection(), getAppleConnection()]);
  return { demo: false, spotifyConnected, appleConnected: Boolean(apple) };
}

export async function connectDemo(provider: unknown): Promise<SessionStatus> {
  if (!isDemoMode()) throw new AppError("Demoläget är avstängt.", 403);
  if (provider !== "spotify" && provider !== "apple") throw new AppError("Välj en musiktjänst.");
  const jar = await cookies();
  const connected = new Set(jar.get(demoCookie)?.value.split(","));
  connected.add(provider);
  jar.set(demoCookie, [...connected].join(","), cookieOptions());
  return { demo: true, spotifyConnected: connected.has("spotify"), appleConnected: connected.has("apple") };
}

export async function requireSession() {
  if (isDemoMode()) {
    const status = await sessionStatus();
    if (status.spotifyConnected && status.appleConnected) return null;
  } else {
    const [spotifyConnected, apple] = await Promise.all([getSpotifyConnection(), getAppleConnection()]);
    if (spotifyConnected && apple) return apple;
  }

  throw new AppError("Anslut Spotify och Apple Music för att fortsätta.", 401);
}

export async function browserSessionId(create = false): Promise<string | undefined> {
  const jar = await cookies();
  const existing = jar.get(browserCookie)?.value;
  if (existing && /^[a-f\d-]{36}$/.test(existing)) return existing;
  if (!create) return;
  const id = randomUUID();
  jar.set(browserCookie, id, cookieOptions());
  return id;
}

export function accountBinding(token?: string): string {
  return token ? createHash("sha256").update(token).digest("hex") : "demo";
}
