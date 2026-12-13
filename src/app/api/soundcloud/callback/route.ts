import { finishOAuth } from "@/lib/provider-oauth";
import { verifySoundCloudAccount } from "@/lib/soundcloud";
import { consumeSoundCloudState, exchangeSoundCloudCode, saveSoundCloudConnection } from "@/lib/soundcloud-auth";

export function GET(request: Request) {
  return finishOAuth(request, "soundcloud", consumeSoundCloudState, async (code, { verifier }) => {
    const token = await exchangeSoundCloudCode(code, verifier);
    const userId = await verifySoundCloudAccount(token.access_token);
    await saveSoundCloudConnection(token, userId);
  });
}
