import { providerAdapter } from "@/lib/catalog";
import { demoPlaylists } from "@/lib/demo";
import { defaultDirection, directions, parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { savedSongsSource } from "@/lib/saved-song-options";
import { assertDirectionAccess, requireSession } from "@/lib/workflow-session";

export async function GET(request: Request) {
  try {
    const value = new URL(request.url).searchParams.get("direction");
    const direction = parseDirection(value ?? defaultDirection);
    if (!direction) throw new AppError("Välj en överföringsriktning.");

    const session = await requireSession(direction);
    assertDirectionAccess(session, direction);
    const savedSongs = savedSongsSource(directions[direction].source);
    if (session.demo) return jsonResponse({ playlists: demoPlaylists(direction), savedSongs });

    const playlists = await providerAdapter(directions[direction].source, session).playlists();
    return jsonResponse({ playlists, savedSongs });
  } catch (error) {
    return errorResponse(error);
  }
}
