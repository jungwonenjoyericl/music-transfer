import { AppError } from "./errors";

export function isDemoMode(): boolean {
  return process.env.MUSIC_TRANSFER_MODE === "demo" || ![
    process.env.SPOTIFY_CLIENT_ID,
    process.env.SPOTIFY_CLIENT_SECRET,
    process.env.APPLE_MUSIC_TEAM_ID,
    process.env.APPLE_MUSIC_KEY_ID,
    process.env.APPLE_MUSIC_PRIVATE_KEY,
  ].every((value) => value?.trim() && !value.startsWith("your_"));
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

  throw new AppError("Begäran måste komma från MusicTransfer.", 403);
}
