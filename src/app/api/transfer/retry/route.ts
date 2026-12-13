import { assertSameOrigin } from "@/lib/config";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { assertPreviewAccess } from "@/lib/preview-access";
import { retryRows } from "@/lib/transfer";
import { openStoredPreview } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId } = await readJson(request);
    if (typeof previewId !== "string") throw new AppError("Choose a previous transfer.");
    const { preview, owner, store, session } = await openStoredPreview(previewId);
    assertPreviewAccess(session, preview.data);
    const retry = store.createRetry(previewId, owner, ({ data, transfer }) => {
      if (transfer?.state.status !== "completed" || !transfer.destination) {
        throw new AppError("Retry is available after a transfer completes.", 409);
      }
      const rows = retryRows(data, transfer);
      if (rows.length === 0) throw new AppError("There are no skipped or failed tracks to review.", 409);
      return {
        ...data,
        retryOf: data.previewId,
        rows,
        ...(data.savedSongsDestination !== "library" && {
          destination: { ...transfer.destination, name: data.destination?.name ?? data.playlist.name },
        }),
      };
    });
    return jsonResponse(retry);
  } catch (error) {
    return errorResponse(error);
  }
}
