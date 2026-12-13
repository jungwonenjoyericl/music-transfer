import { finishOAuth } from "@/lib/provider-oauth";
import { verifySpotifyAccount } from "@/lib/spotify";
import { consumeSpotifyState, exchangeSpotifyCode, saveSpotifyConnection } from "@/lib/spotify-auth";

export function GET(request: Request) {
  return finishOAuth(request, "spotify", consumeSpotifyState, async (code, { direction, intent }) => {
    const token = await exchangeSpotifyCode(code, direction, intent);
    const userId = await verifySpotifyAccount(token.access_token);
    await saveSpotifyConnection(token, userId);
  });
}
