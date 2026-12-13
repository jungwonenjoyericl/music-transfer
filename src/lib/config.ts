import { AppError } from "./errors";
import { providerIds, type Provider } from "./direction";

const providerVariables: Record<Provider, string[]> = {
  spotify: ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"],
  apple: ["APPLE_MUSIC_TEAM_ID", "APPLE_MUSIC_KEY_ID", "APPLE_MUSIC_PRIVATE_KEY"],
  soundcloud: ["SOUNDCLOUD_CLIENT_ID", "SOUNDCLOUD_CLIENT_SECRET"],
  youtube: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"],
};

export function providerConfigured(provider: Provider): boolean {
  return providerVariables[provider].every((key) => {
    const value = process.env[key]?.trim();
    return Boolean(value && !value.startsWith("your_"));
  });
}

export function isDemoMode(): boolean {
  return process.env.MUSIC_TRANSFER_MODE === "demo" || providerIds.filter(providerConfigured).length < 2;
}

export function appOrigin(): string {
  return new URL(process.env.APP_ORIGIN || "http://127.0.0.1:3000").origin;
}

export function secureCookies(): boolean {
  return appOrigin().startsWith("https://");
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin === appOrigin()) return;

  // Demo also works through a development preview URL; it has no provider credentials.
  if (isDemoMode() && origin && request.headers.get("sec-fetch-site") === "same-origin") return;

  throw new AppError("The request must come from MusicTransfer.", 403);
}
