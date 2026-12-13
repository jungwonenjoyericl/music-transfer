import { finishOAuth } from "@/lib/provider-oauth";
import { verifyYouTubeAccount } from "@/lib/youtube";
import { consumeYouTubeState, exchangeYouTubeCode, saveYouTubeConnection } from "@/lib/youtube-auth";

export function GET(request: Request) {
  return finishOAuth(request, "youtube", consumeYouTubeState, async (code, { direction, verifier }) => {
    const token = await exchangeYouTubeCode(code, direction, verifier);
    const userId = await verifyYouTubeAccount(token.access_token);
    await saveYouTubeConnection(token, userId);
  });
}
