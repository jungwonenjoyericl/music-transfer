import { NextResponse } from "next/server";
import { appOrigin, isDemoMode, providerConfigured } from "./config";
import {
  defaultArtistDirection, defaultDirection, directions, getDirection, parseDirection, parseTransferIntent,
  supportsArtistDirection, type Provider, type TransferDirection, type TransferIntent,
} from "./direction";
import { AppError } from "./errors";

type OAuthProvider = Exclude<Provider, "apple">;
type OAuthStatus = "connected" | "denied" | "error";
type AuthorizationState = { direction: TransferDirection; intent?: TransferIntent };

function redirectHome(provider: OAuthProvider, status?: OAuthStatus, direction = defaultDirection, intent: TransferIntent = "playlists") {
  const url = new URL(intent === "artists" ? "/artists" : intent === "albums" ? "/albums" : "/", appOrigin());
  if (status) url.searchParams.set(provider, status);
  if (direction !== defaultDirection || intent === "artists" || intent === "albums") url.searchParams.set("direction", direction);
  if (intent !== "playlists") url.searchParams.set("intent", intent);
  return NextResponse.redirect(url, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

function involves(direction: TransferDirection, provider: OAuthProvider): boolean {
  const { source, target } = directions[direction];
  return source === provider || target === provider;
}

export async function connectOAuth(
  request: Request,
  provider: OAuthProvider,
  start: (direction: TransferDirection, intent: TransferIntent) => Promise<URL>,
) {
  const params = new URL(request.url).searchParams;
  const intent = parseTransferIntent(params.get("intent"));
  const fallback = intent === "artists" ? defaultArtistDirection : defaultDirection;
  const direction = parseDirection(params.get("direction")) ?? getDirection(provider, "spotify") ?? fallback;
  if (isDemoMode()) return redirectHome(provider, undefined, direction, intent);
  try {
    if (!providerConfigured(provider) || !involves(direction, provider) || (intent === "artists" && !supportsArtistDirection(direction))) {
      return redirectHome(provider, "error", direction, intent);
    }
    return NextResponse.redirect(await start(direction, intent), {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return redirectHome(provider, "error", direction, intent);
  }
}

export async function finishOAuth<State extends AuthorizationState>(
  request: Request,
  provider: OAuthProvider,
  consume: (state: string | null) => Promise<State | undefined>,
  complete: (code: string, state: State) => Promise<void>,
) {
  if (isDemoMode()) return redirectHome(provider);
  if (!providerConfigured(provider)) return redirectHome(provider, "error");

  const parameters = new URL(request.url).searchParams;
  const state = await consume(parameters.get("state"));
  if (!state || !involves(state.direction, provider)) return redirectHome(provider, "error");
  if (parameters.get("error") === "access_denied") return redirectHome(provider, "denied", state.direction, state.intent);
  const code = parameters.get("code");
  if (parameters.has("error") || !code) return redirectHome(provider, "error", state.direction, state.intent);

  try {
    await complete(code, state);
    return redirectHome(provider, "connected", state.direction, state.intent);
  } catch (error) {
    return redirectHome(provider, error instanceof AppError && error.status === 403 ? "denied" : "error", state.direction, state.intent);
  }
}
