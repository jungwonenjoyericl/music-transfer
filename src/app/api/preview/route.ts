import { catalogLookup, providerAdapter } from "@/lib/catalog";
import { assertSameOrigin } from "@/lib/config";
import { readDemoPlaylist } from "@/lib/demo";
import { defaultDirection, directions, parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { generatePreviewRows } from "@/lib/preview";
import { previewStore } from "@/lib/preview-store";
import { assertDirectionAccess, browserSessionId, requireSession } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { playlistId, direction: value = defaultDirection } = await readJson(request);
    const direction = parseDirection(value);
    if (!direction) throw new AppError("Välj en överföringsriktning.");
    if (typeof playlistId !== "string" || !playlistId) throw new AppError("Välj en spellista.");

    const session = await requireSession(direction);
    assertDirectionAccess(session, direction);
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("Det gick inte att skapa en förhandsgranskning.", 500);

    const { playlist, tracks } = session.demo
      ? readDemoPlaylist(playlistId, direction)
      : await providerAdapter(directions[direction].source, session).read(playlistId);
    const target = await catalogLookup(direction, session);
    const rows = await generatePreviewRows(tracks, target);
    return jsonResponse(previewStore().create({ direction, playlist, rows }, browserId, session.account));
  } catch (error) {
    return errorResponse(error);
  }
}
