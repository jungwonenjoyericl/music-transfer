import { findAppleTracksByIsrc, readApplePlaylist, searchAppleTracks } from "@/lib/apple";
import { assertSameOrigin } from "@/lib/config";
import { demoLookupTarget, readDemoPlaylist } from "@/lib/demo";
import { defaultDirection, parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { generatePreviewRows, type LookupTarget } from "@/lib/preview";
import { storePreview } from "@/lib/preview-store";
import { readSpotifyPlaylist, spotifyLookupTarget } from "@/lib/spotify";
import { assertDirectionAccess, browserSessionId, requireSession } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { playlistId, direction: value = defaultDirection } = await readJson(request);
    const direction = parseDirection(value);
    if (!direction) throw new AppError("Välj en överföringsriktning.");
    if (typeof playlistId !== "string" || !playlistId) throw new AppError("Välj en spellista.");

    const session = await requireSession();
    assertDirectionAccess(session, direction);
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("Det gick inte att skapa en förhandsgranskning.", 500);

    if (session.demo) {
      const { playlist, tracks } = readDemoPlaylist(playlistId, direction);
      const rows = await generatePreviewRows(tracks, demoLookupTarget(direction));
      return jsonResponse(storePreview({ direction, playlist, rows }, browserId, session.account));
    }

    const { token, storefront } = session.apple;
    const { playlist, tracks } = direction === "apple-to-spotify"
      ? await readApplePlaylist(playlistId, token, storefront)
      : await readSpotifyPlaylist(playlistId);
    const target: LookupTarget = direction === "apple-to-spotify" ? await spotifyLookupTarget() : {
      byIsrc: (isrc) => findAppleTracksByIsrc(storefront, isrc),
      search: (track) => searchAppleTracks(storefront, track),
    };
    const rows = await generatePreviewRows(tracks, target);
    return jsonResponse(storePreview({ direction, playlist, rows }, browserId, session.account));
  } catch (error) {
    return errorResponse(error);
  }
}
