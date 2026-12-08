import { createHash, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { getAppleConnection } from "./apple-session";
import { isDemoMode, secureCookies } from "./config";
import type { TransferDirection } from "./direction";
import { AppError } from "./errors";
import { getSpotifyConnection } from "./spotify-auth";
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

function demoStatus(connected: Set<string>): SessionStatus {
  return {
    demo: true,
    spotifyConnected: connected.has("spotify"),
    spotifyCanWrite: connected.has("spotify"),
    appleConnected: connected.has("apple"),
  };
}

export async function sessionStatus(): Promise<SessionStatus> {
  if (isDemoMode()) {
    const jar = await cookies();
    return demoStatus(new Set(jar.get(demoCookie)?.value.split(",")));
  }

  const [spotify, apple] = await Promise.all([getSpotifyConnection(), getAppleConnection()]);
  return { demo: false, spotifyConnected: Boolean(spotify), spotifyCanWrite: spotify?.canWrite ?? false, appleConnected: Boolean(apple) };
}

export async function connectDemo(provider: unknown): Promise<SessionStatus> {
  if (!isDemoMode()) throw new AppError("Demoläget är avstängt.", 403);
  if (provider !== "spotify" && provider !== "apple") throw new AppError("Välj en musiktjänst.");
  const jar = await cookies();
  const connected = new Set(jar.get(demoCookie)?.value.split(","));
  connected.add(provider);
  jar.set(demoCookie, [...connected].join(","), cookieOptions());
  return demoStatus(connected);
}

export async function requireSession() {
  if (isDemoMode()) {
    const status = await sessionStatus();
    if (status.spotifyConnected && status.appleConnected) return { demo: true as const, account: "demo" };
  } else {
    const [spotify, apple] = await Promise.all([getSpotifyConnection(), getAppleConnection()]);
    if (spotify && apple) {
      const account = createHash("sha256").update(apple.token).update("\0").update(spotify.userId).digest("hex");
      return { demo: false as const, spotify, apple, account };
    }
  }

  throw new AppError("Anslut Spotify och Apple Music för att fortsätta.", 401);
}

export function assertDirectionAccess(session: Awaited<ReturnType<typeof requireSession>>, direction: TransferDirection) {
  if (direction === "apple-to-spotify" && !session.demo && !session.spotify.canWrite) {
    throw new AppError("Anslut Spotify igen och godkänn att appen får skapa privata spellistor.", 403);
  }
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
