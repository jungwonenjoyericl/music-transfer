import { connectOAuth } from "@/lib/provider-oauth";
import { startSoundCloudAuthorization } from "@/lib/soundcloud-auth";

export function GET(request: Request) {
  return connectOAuth(request, "soundcloud", startSoundCloudAuthorization);
}
