import { artistCatalog } from "@/lib/artist-catalog";
import { markFollowing, openArtistPreview } from "@/lib/artist-workflow";
import { assertSameOrigin } from "@/lib/config";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { assertArtistAccess } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId, position, query } = await readJson(request);
    const term = typeof query === "string" ? query.trim() : "";
    if (typeof previewId !== "string" || !Number.isInteger(position) || !term || term.length > 200) {
      throw new AppError("Choose an artist and enter a search term of up to 200 characters.", 400);
    }
    const { store, session, owner, preview } = await openArtistPreview(previewId);
    if (preview.transfer) throw new AppError("The transfer has already started.", 409);
    if (!preview.data.rows.some((row) => row.position === position)) throw new AppError("The artist is not in this list.", 400);
    assertArtistAccess(session, preview.data.direction);

    const target = artistCatalog(preview.data.direction, session);
    const candidates = markFollowing(await target.search(term), new Set(preview.data.followingIds));
    if (candidates.length === 0) return jsonResponse({ candidates });

    const current = store.read(previewId, owner);
    if (current.transfer) throw new AppError("The transfer has already started.", 409);
    const rows = current.data.rows.map((row) => {
      if (row.position !== position) return row;
      const combined = new Map([...row.candidates, ...candidates].map((candidate) => [candidate.id, candidate]));
      return { ...row, candidates: [...combined.values()] };
    });
    if (!store.save(current, { data: { ...current.data, rows } })) throw new AppError("The list was updated. Search again.", 409);
    return jsonResponse({ candidates });
  } catch (error) {
    return errorResponse(error);
  }
}
