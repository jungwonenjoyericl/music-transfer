import { NextResponse } from "next/server";
import { appOrigin, isDemoMode, providerConfigured } from "./config";
import { defaultDirection, directions, getDirection, parseDirection, type Provider, type TransferDirection } from "./direction";
import { AppError } from "./errors";

type OAuthProvider = Exclude<Provider, "apple">;
type OAuthStatus = "connected" | "denied" | "error";
type AuthorizationState = { direction: TransferDirection };

function redirectHome(provider: OAuthProvider, status?: OAuthStatus, direction = defaultDirection) {
  const url = new URL("/", appOrigin());
  if (status) url.searchParams.set(provider, status);
  if (direction !== defaultDirection) url.searchParams.set("direction", direction);
  return NextResponse.redirect(url, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

function involves(direction: TransferDirection, provider: OAuthProvider): boolean {
  const { source, target } = directions[direction];
  return source === provider || target === provider;
}

export async function connectOAuth(
  request: Request,
  provider: OAuthProvider,
  start: (direction: TransferDirection) => Promise<URL>,
) {
  if (isDemoMode()) return redirectHome(provider);
  const direction = parseDirection(new URL(request.url).searchParams.get("direction"))
    ?? getDirection(provider, "spotify") ?? defaultDirection;
  try {
    if (!providerConfigured(provider) || !involves(direction, provider)) return redirectHome(provider, "error", direction);
    return NextResponse.redirect(await start(direction), {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return redirectHome(provider, "error", direction);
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
  if (parameters.get("error") === "access_denied") return redirectHome(provider, "denied", state.direction);
  const code = parameters.get("code");
  if (parameters.has("error") || !code) return redirectHome(provider, "error", state.direction);

  try {
    await complete(code, state);
    return redirectHome(provider, "connected", state.direction);
  } catch (error) {
    return redirectHome(provider, error instanceof AppError && error.status === 403 ? "denied" : "error", state.direction);
  }
}
