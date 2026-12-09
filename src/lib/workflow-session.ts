import { createHash, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { getAppleConnection } from "./apple-session";
import { isDemoMode, providerConfigured, secureCookies } from "./config";
import { directions, isProvider, providerIds, providers, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { previewStore } from "./preview-store";
import { getSoundCloudConnection } from "./soundcloud-auth";
import { getSpotifyConnection } from "./spotify-auth";
import type { SessionStatus } from "./workflow-types";
import { getYouTubeConnection } from "./youtube-auth";

const demoCookie = "musictransfer-demo";
const browserCookie = "musictransfer-browser";
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: secureCookies(),
  path: "/",
  maxAge: 86_400,
});

function status(demo: boolean, connectionStatus: SessionStatus["providers"]): SessionStatus {
  return {
    demo,
    providers: connectionStatus,
    spotifyConnected: connectionStatus.spotify.connected,
    spotifyCanWrite: connectionStatus.spotify.canWrite,
    appleConnected: connectionStatus.apple.connected,
  };
}

function demoStatus(connected: Set<string>): SessionStatus {
  const entries = providerIds.map((id) => [id, { available: true, connected: connected.has(id), canWrite: connected.has(id) }]);
  return status(true, Object.fromEntries(entries) as SessionStatus["providers"]);
}

async function liveConnections() {
  const [spotify, apple, soundcloud, youtube] = await Promise.all([
    providerConfigured("spotify") ? getSpotifyConnection() : null,
    providerConfigured("apple") ? getAppleConnection() : null,
    providerConfigured("soundcloud") ? getSoundCloudConnection() : null,
    providerConfigured("youtube") ? getYouTubeConnection() : null,
  ]);
  return { spotify, apple, soundcloud, youtube };
}

export async function sessionStatus(): Promise<SessionStatus> {
  if (isDemoMode()) {
    const jar = await cookies();
    return demoStatus(new Set(jar.get(demoCookie)?.value.split(",")));
  }

  const connections = await liveConnections();
  const entries = providerIds.map((id) => {
    const connection = connections[id];
    return [id, {
      available: providerConfigured(id),
      connected: Boolean(connection),
      canWrite: Boolean(connection && (!("canWrite" in connection) || connection.canWrite === true)),
    }];
  });
  return status(false, Object.fromEntries(entries) as SessionStatus["providers"]);
}

export async function connectDemo(provider: unknown): Promise<SessionStatus> {
  if (!isDemoMode()) throw new AppError("Demoläget är avstängt.", 403);
  if (!isProvider(provider)) throw new AppError("Välj en musiktjänst.");
  const jar = await cookies();
  const connected = new Set(jar.get(demoCookie)?.value.split(","));
  connected.add(provider);
  jar.set(demoCookie, [...connected].join(","), cookieOptions());
  return demoStatus(connected);
}

export async function requireSession(direction: TransferDirection) {
  const { source, target, sourceName, targetName } = directions[direction];
  if (isDemoMode()) {
    const status = await sessionStatus();
    if (status.providers[source].connected && status.providers[target].connected) return { demo: true as const, account: "demo" };
  } else {
    if (!providerConfigured(source) || !providerConfigured(target)) {
      throw new AppError("Båda tjänsterna behöver vara konfigurerade på servern.", 503);
    }
    const connections = await liveConnections();
    const { apple, spotify, soundcloud, youtube } = connections;
    const identities = { apple: apple?.token, spotify: spotify?.userId, soundcloud: soundcloud?.userId, youtube: youtube?.userId };
    if (identities[source] && identities[target]) {
      // Keep saved Spotify/Apple transfers accessible with the previous account key.
      const pair = direction === "spotify-to-apple" || direction === "apple-to-spotify";
      const key = pair && apple && spotify
        ? `${apple.token}\0${spotify.userId}`
        : JSON.stringify([source, identities[source], target, identities[target]]);
      const account = createHash("sha256").update(key).digest("hex");
      return { demo: false as const, connections, account };
    }
  }

  throw new AppError(`Anslut ${sourceName} och ${targetName} för att fortsätta.`, 401);
}

export type WorkflowSession = Awaited<ReturnType<typeof requireSession>>;

export function assertDirectionAccess(session: WorkflowSession, direction: TransferDirection) {
  if (session.demo) return;
  const { target } = directions[direction];
  if ((target === "spotify" || target === "youtube") && !session.connections[target]?.canWrite) {
    throw new AppError(`Anslut ${providers[target]} igen och godkänn att appen får skapa privata spellistor.`, 403);
  }
}

export async function openStoredPreview(id: string) {
  const browserId = await browserSessionId();
  const store = previewStore();
  const direction = store.readDirection(id, browserId);
  const session = await requireSession(direction);
  const owner = { browserId, account: session.account };
  return { store, session, owner, preview: store.read(id, owner) };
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
