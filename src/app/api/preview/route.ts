import { findAppleTracksByIsrc, searchAppleTracks } from "@/lib/apple";
import { assertSameOrigin } from "@/lib/config";
import { demoLookupTarget, demoPlaylists, demoPlaylistTracks } from "@/lib/demo";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { generatePreviewRows } from "@/lib/preview";
import { storePreview } from "@/lib/preview-store";
import { readSpotifyPlaylist } from "@/lib/spotify";
import { accountBinding, browserSessionId, requireSession } from "@/lib/workflow-session";

function readDemoPlaylist(playlistId: string) {
  const playlist = demoPlaylists().find(({ id }) => id === playlistId);
  if (!playlist) throw new AppError("Demospellistan finns inte.", 404);
  return { playlist, tracks: demoPlaylistTracks(playlistId) };
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const apple = await requireSession();
    const { playlistId } = await readJson(request);
    if (typeof playlistId !== "string" || !playlistId) throw new AppError("Välj en spellista.");

    const { playlist, tracks } = apple ? await readSpotifyPlaylist(playlistId) : readDemoPlaylist(playlistId);
    const rows = await generatePreviewRows(tracks, apple ? {
      byIsrc: (isrc) => findAppleTracksByIsrc(apple.storefront, isrc),
      search: (track) => searchAppleTracks(apple.storefront, track),
    } : demoLookupTarget);

    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("Det gick inte att skapa en förhandsgranskning.", 500);
    return jsonResponse(storePreview({ playlist, rows }, browserId, accountBinding(apple?.token)));
  } catch (error) {
    return errorResponse(error);
  }
}
