import { connectOAuth } from "@/lib/provider-oauth";
import { startYouTubeAuthorization } from "@/lib/youtube-auth";

export function GET(request: Request) {
  return connectOAuth(request, "youtube", startYouTubeAuthorization);
}
