import { demoPlaylists } from "@/lib/demo";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { getSpotifyPlaylists } from "@/lib/spotify";
import { requireSession } from "@/lib/workflow-session";

export async function GET() {
  try {
    const apple = await requireSession();
    return jsonResponse({ playlists: apple ? await getSpotifyPlaylists() : demoPlaylists() });
  } catch (error) {
    return errorResponse(error);
  }
}
