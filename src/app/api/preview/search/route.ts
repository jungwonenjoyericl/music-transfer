import { catalogLookup } from "@/lib/catalog";
import { assertSameOrigin } from "@/lib/config";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { previewStore } from "@/lib/preview-store";
import { assertDirectionAccess, browserSessionId, requireSession } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId, position, query } = await readJson(request);
    if (typeof previewId !== "string" || typeof position !== "number" || !Number.isInteger(position)) {
      throw new AppError("Välj en låt i förhandsgranskningen.");
    }
    const id = previewId;
    const term = typeof query === "string" ? query.trim() : "";
    if (!term || term.length > 200) throw new AppError("Ange en söktext på högst 200 tecken.");

    const session = await requireSession();
    const owner = { account: session.account, browserId: await browserSessionId() };
    const store = previewStore();
    function readSearchablePreview() {
      const entry = store.read(id, owner);
      if (entry.transfer) throw new AppError("Låtvalen är låsta eftersom kopieringen har startat.", 409);
      const row = entry.data.rows.find((row) => row.position === position);
      if (!row || row.status === "unavailable") throw new AppError("Låten kan inte sökas i katalogen.");
      return { entry, row };
    }

    const { entry: initial } = readSearchablePreview();
    assertDirectionAccess(session, initial.data.direction);
    const target = await catalogLookup(initial.data.direction, session);
    const matches = await target.search(term);
    if (matches.length === 0) return jsonResponse({ matches });

    const { entry, row } = readSearchablePreview();
    const candidates = new Map([...row.candidates, ...matches].map((candidate) => [candidate.id, candidate]));
    const rows = entry.data.rows.map((item) => item === row ? { ...row, candidates: [...candidates.values()] } : item);
    if (!store.save(entry, { data: { ...entry.data, rows } })) {
      throw new AppError("Låtvalen har ändrats. Sök igen.", 409);
    }
    return jsonResponse({ matches });
  } catch (error) {
    return errorResponse(error);
  }
}
