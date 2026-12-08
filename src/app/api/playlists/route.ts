import { getApplePlaylists } from "@/lib/apple";
import { demoPlaylists } from "@/lib/demo";
import { defaultDirection, parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { getSpotifyPlaylists } from "@/lib/spotify";
import { assertDirectionAccess, requireSession } from "@/lib/workflow-session";

export async function GET(request: Request) {
  try {
    const value = new URL(request.url).searchParams.get("direction");
    const direction = parseDirection(value ?? defaultDirection);
    if (!direction) throw new AppError("Välj en överföringsriktning.");

    const session = await requireSession();
    assertDirectionAccess(session, direction);
    if (session.demo) return jsonResponse({ playlists: demoPlaylists(direction) });

    const playlists = direction === "apple-to-spotify"
      ? await getApplePlaylists(session.apple.token)
      : await getSpotifyPlaylists();
    return jsonResponse({ playlists });
  } catch (error) {
    return errorResponse(error);
  }
}
