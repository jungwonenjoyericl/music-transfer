import { artistCatalog } from "@/lib/artist-catalog";
import {
  artistProgress, claimArtistWrite, confirmArtistTransfer, openArtistPreview, performArtistWrite,
} from "@/lib/artist-workflow";
import { assertSameOrigin } from "@/lib/config";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { assertArtistAccess } from "@/lib/workflow-session";

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("previewId");
    if (!id) throw new AppError("Choose an artist transfer.");
    const { preview } = await openArtistPreview(id);
    return jsonResponse(artistProgress(preview));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId, selections } = await readJson(request);
    if (typeof previewId !== "string") throw new AppError("Preview artists before transferring them.");
    const { store, session, owner, preview } = await openArtistPreview(previewId);
    const { direction } = preview.data;
    assertArtistAccess(session, direction);

    if (selections !== undefined) {
      const transfer = confirmArtistTransfer(preview.data, selections, preview.transfer);
      if (preview.transfer) return jsonResponse(artistProgress(preview));
      const saved = store.save(preview, { transfer });
      if (saved) return jsonResponse(artistProgress(saved));

      const current = store.read(previewId, owner);
      if (!current.transfer) throw new AppError("The list changed. Confirm your artist selections again.", 409);
      confirmArtistTransfer(current.data, selections, current.transfer);
      return jsonResponse(artistProgress(current));
    }

    const next = preview.transfer && claimArtistWrite(preview.transfer);
    if (!next) return jsonResponse(artistProgress(preview));

    const target = artistCatalog(direction, session);
    const claimed = store.save(preview, { transfer: next });
    if (!claimed) return jsonResponse(artistProgress(store.read(previewId, owner)));

    const transfer = await performArtistWrite(next, target, direction);
    const saved = store.save(claimed, { transfer });
    return jsonResponse(artistProgress(saved ?? store.read(previewId, owner)));
  } catch (error) {
    return errorResponse(error);
  }
}
