import { catalogLookup } from "@/lib/catalog";
import { assertSameOrigin } from "@/lib/config";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import type { StoredPreview } from "@/lib/preview-store";
import { assertPreviewAccess } from "@/lib/preview-access";
import { openStoredPreview } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId, position, query } = await readJson(request);
    if (typeof previewId !== "string" || typeof position !== "number" || !Number.isInteger(position)) {
      throw new AppError("Choose a track from the preview.");
    }
    const id = previewId;
    const term = typeof query === "string" ? query.trim() : "";
    if (!term || term.length > 200) throw new AppError("Enter a search term of up to 200 characters.");

    const { store, session, owner, preview: initial } = await openStoredPreview(id);
    function searchableRow(entry: StoredPreview) {
      if (entry.transfer) throw new AppError("The track selections are locked because the transfer has started.", 409);
      const row = entry.data.rows.find((row) => row.position === position);
      if (!row || row.status === "unavailable") throw new AppError("This track cannot be searched in the catalog.");
      return row;
    }

    searchableRow(initial);
    assertPreviewAccess(session, initial.data);
    const target = await catalogLookup(initial.data.direction, session);
    const matches = await target.search(term);
    if (matches.length === 0) return jsonResponse({ matches });

    const entry = store.read(id, owner);
    const row = searchableRow(entry);
    const candidates = new Map([...row.candidates, ...matches].map((candidate) => [candidate.id, candidate]));
    const rows = entry.data.rows.map((item) => item === row ? { ...row, candidates: [...candidates.values()] } : item);
    if (!store.save(entry, { data: { ...entry.data, rows } })) {
      throw new AppError("The track selections changed. Search again.", 409);
    }
    return jsonResponse({ matches });
  } catch (error) {
    return errorResponse(error);
  }
}
