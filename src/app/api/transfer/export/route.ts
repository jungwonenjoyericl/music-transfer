import { AppError, errorResponse } from "@/lib/errors";
import { serializeTrackCsv } from "@/lib/track-csv";
import { transferProgress } from "@/lib/transfer";
import { openStoredPreview } from "@/lib/workflow-session";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const id = params.get("previewId");
    if (!id) throw new AppError("Välj en förhandsgranskning eller kopiering.");
    const { preview: { data, transfer } } = await openStoredPreview(id);
    const unresolved = params.get("scope") === "unresolved";
    const positions = new Map(transfer?.tracks.map(({ position }, index) => [position, index]));
    const failed = new Set(transfer?.failures.map(({ position }) => position));
    const existing = new Set(transfer?.initiallyPresentPositions);
    const unconfirmed = transfer && transferProgress(data, transfer).result.unconfirmed;
    const rows = data.rows.flatMap(({ position, track, status }) => {
      const index = positions.get(position);
      let outcome: string = status;
      if (transfer) {
        if (existing.has(position)) outcome = "already-present";
        else if (index === undefined) outcome = status === "unavailable" ? status : "skipped";
        else if (failed.has(position)) outcome = "failed";
        else if (index < transfer.cursor) outcome = "copied";
        else if (index < transfer.cursor + (unconfirmed ?? 0)) outcome = "unconfirmed";
        else outcome = "remaining";
      }
      if (unresolved && (outcome === "copied" || outcome === "already-present" || outcome === "confident")) return [];
      return [{ track, status: outcome }];
    });
    const filename = unresolved ? "olosta-latar.csv" : "latlista.csv";
    return new Response(serializeTrackCsv(rows), { headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    return errorResponse(error);
  }
}
