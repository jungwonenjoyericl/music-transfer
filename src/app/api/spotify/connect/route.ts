import { connectOAuth } from "@/lib/provider-oauth";
import { startSpotifyAuthorization } from "@/lib/spotify-auth";

export function GET(request: Request) {
  return connectOAuth(request, "spotify", startSpotifyAuthorization);
}
