import { NextResponse } from "next/server";
import { appOrigin, isDemoMode } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { verifySpotifyAccount } from "@/lib/spotify";
import { consumeSpotifyState, exchangeSpotifyCode, saveSpotifyConnection } from "@/lib/spotify-auth";

function redirectHome(status?: "connected" | "denied" | "error") {
  const url = new URL("/", appOrigin());
  if (status) url.searchParams.set("spotify", status);
  return NextResponse.redirect(url, {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function GET(request: Request) {
  if (isDemoMode()) return redirectHome();

  const parameters = new URL(request.url).searchParams;
  if (!(await consumeSpotifyState(parameters.get("state")))) return redirectHome("error");
  if (parameters.get("error") === "access_denied") return redirectHome("denied");

  const code = parameters.get("code");
  if (parameters.has("error") || !code) return redirectHome("error");

  try {
    const token = await exchangeSpotifyCode(code);
    const userId = await verifySpotifyAccount(token.access_token);
    await saveSpotifyConnection(token, userId);
    return redirectHome("connected");
  } catch (error) {
    return redirectHome(error instanceof AppError && error.status === 403 ? "denied" : "error");
  }
}
