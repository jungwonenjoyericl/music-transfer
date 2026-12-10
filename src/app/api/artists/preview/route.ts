import { artistCatalog } from "@/lib/artist-catalog";
import type { ArtistPreview } from "@/lib/artist-types";
import { artistPreviewStore, generateArtistDraft } from "@/lib/artist-workflow";
import { assertSameOrigin } from "@/lib/config";
import { defaultArtistDirection, parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { assertArtistAccess, assertArtistDirection, browserSessionId, requireSession } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { direction: value = defaultArtistDirection } = await readJson(request);
    const direction = parseDirection(value);
    if (!direction) throw new AppError("Välj en källa och ett mål.", 400);
    assertArtistDirection(direction);

    const session = await requireSession(direction);
    assertArtistAccess(session, direction);
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("Det gick inte att skapa en artistförhandsgranskning.", 500);

    const draft = await generateArtistDraft(direction, artistCatalog(direction, session));
    const { previewId, rows } = artistPreviewStore().create(draft, browserId, session.account);
    return jsonResponse<ArtistPreview>({ previewId, direction, rows });
  } catch (error) {
    return errorResponse(error);
  }
}
