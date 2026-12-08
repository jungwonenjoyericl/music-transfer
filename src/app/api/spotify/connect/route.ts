import { NextResponse } from "next/server";
import { appOrigin, isDemoMode } from "@/lib/config";
import { defaultDirection, parseDirection } from "@/lib/direction";
import { startSpotifyAuthorization } from "@/lib/spotify-auth";

export async function GET(request: Request) {
  if (isDemoMode()) return NextResponse.redirect(new URL("/", appOrigin()));

  const direction = parseDirection(new URL(request.url).searchParams.get("direction")) ?? defaultDirection;
  try {
    return NextResponse.redirect(await startSpotifyAuthorization(direction), {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return NextResponse.redirect(new URL(`/?spotify=error&direction=${direction}`, appOrigin()));
  }
}
