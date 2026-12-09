import { finishOAuth } from "@/lib/provider-oauth";
import { verifySpotifyAccount } from "@/lib/spotify";
import { consumeSpotifyState, exchangeSpotifyCode, saveSpotifyConnection } from "@/lib/spotify-auth";

export function GET(request: Request) {
  return finishOAuth(request, "spotify", async (state) => {
    const direction = await consumeSpotifyState(state);
    return direction ? { direction } : undefined;
  }, async (code, { direction }) => {
    const token = await exchangeSpotifyCode(code, direction);
    const userId = await verifySpotifyAccount(token.access_token);
    await saveSpotifyConnection(token, userId);
  });
}
