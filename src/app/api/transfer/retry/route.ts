import { assertSameOrigin } from "@/lib/config";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { assertPreviewAccess } from "@/lib/preview-access";
import { retryRows } from "@/lib/transfer";
import { openStoredPreview } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId } = await readJson(request);
    if (typeof previewId !== "string") throw new AppError("Välj en tidigare överföring.");
    const { preview, owner, store, session } = await openStoredPreview(previewId);
    assertPreviewAccess(session, preview.data);
    const retry = store.createRetry(previewId, owner, ({ data, transfer }) => {
      if (transfer?.state.status !== "completed" || !transfer.destination) {
        throw new AppError("Endast en avslutad kopiering kan försökas igen.", 409);
      }
      const rows = retryRows(data, transfer);
      if (rows.length === 0) throw new AppError("Det finns inga överhoppade eller misslyckade låtar att gå igenom.", 409);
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
