import { assertSameOrigin } from "@/lib/config";
import { filterExistingSelections, getDestination, playlistTransferTarget } from "@/lib/destination";
import { directions } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { assertPreviewAccess } from "@/lib/preview-access";
import type { StoredPreview } from "@/lib/preview-store";
import { savedSongsTransferTarget, savedSongsWriteLimit } from "@/lib/saved-songs";
import { nextTransferWrite, performTransferWrite, prepareTransfer, startTransfer, transferProgress } from "@/lib/transfer";
import { openStoredPreview } from "@/lib/workflow-session";

function progressResponse({ data, transfer }: StoredPreview) {
  if (!transfer) throw new AppError("The transfer has not started.", 404);
  return jsonResponse(transferProgress(data, transfer));
}

export async function GET(request: Request) {
  try {
    const previewId = new URL(request.url).searchParams.get("previewId");
    if (!previewId) throw new AppError("Choose a transfer.");
    const { preview } = await openStoredPreview(previewId);
    return progressResponse(preview);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId, selections } = await readJson(request);
    if (typeof previewId !== "string") throw new AppError("Preview the playlist before transferring it.");

    const { store, session, owner, preview } = await openStoredPreview(previewId);
    const { direction, playlist, rows, destination, savedSongsDestination } = preview.data;
    assertPreviewAccess(session, preview.data);

    if (selections !== undefined) {
      const items = prepareTransfer(rows, selections);
      if (preview.transfer) {
        startTransfer(items, preview.transfer);
        return progressResponse(preview);
      }
      const existing = destination && await getDestination(direction, session, destination.id, owner.browserId);
      const options = existing ? {
        destination: existing.destination,
        presentPositions: filterExistingSelections(rows, items, existing.tracks).presentPositions,
      } : undefined;
      const transfer = startTransfer(items, undefined, options);
      const confirmed = store.save(preview, { transfer });
      if (confirmed) return progressResponse(confirmed);

      const current = store.read(previewId, owner);
      if (!current.transfer) throw new AppError("The track selections changed. Confirm the transfer again.", 409);
      startTransfer(items, current.transfer);
      return progressResponse(current);
    }
    if (!preview.transfer) return progressResponse(preview);

    const targetProvider = directions[direction].target;
    const limit = savedSongsDestination ? savedSongsWriteLimit(direction, savedSongsDestination) : targetProvider === "youtube" ? 1 : undefined;
    const next = nextTransferWrite(preview.transfer, Date.now(), limit);
    if (!next) return progressResponse(preview);

    const target = savedSongsDestination
      ? await savedSongsTransferTarget(direction, session, savedSongsDestination)
      : await playlistTransferTarget(direction, session, playlist.id, owner.browserId, Boolean(destination));
    const claimed = store.save(preview, { transfer: next });
    if (!claimed) return progressResponse(store.read(previewId, owner));

    const transfer = await performTransferWrite(playlist.name, next, target);
    const saved = store.save(claimed, { transfer });
    return progressResponse(saved ?? store.read(previewId, owner));
  } catch (error) {
    return errorResponse(error);
  }
}
