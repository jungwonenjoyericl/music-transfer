import { NextResponse } from "next/server";
import { appOrigin, isDemoMode } from "@/lib/config";
import { startSpotifyAuthorization } from "@/lib/spotify-auth";

export async function GET() {
  if (isDemoMode()) return NextResponse.redirect(new URL("/", appOrigin()));

  try {
    return NextResponse.redirect(await startSpotifyAuthorization(), {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return NextResponse.redirect(new URL("/?spotify=error", appOrigin()));
  }
}
