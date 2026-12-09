import { providerAdapter } from "@/lib/catalog";
import { assertSameOrigin } from "@/lib/config";
import { demoTransferTarget } from "@/lib/demo";
import { directions } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import type { StoredPreview } from "@/lib/preview-store";
import { nextTransferWrite, performTransferWrite, prepareTransfer, startTransfer, transferProgress } from "@/lib/transfer";
import { assertDirectionAccess, openStoredPreview } from "@/lib/workflow-session";

function progressResponse({ data, transfer }: StoredPreview) {
  if (!transfer) throw new AppError("Kopieringen har inte startat.", 404);
  return jsonResponse(transferProgress(data, transfer));
}

export async function GET(request: Request) {
  try {
    const previewId = new URL(request.url).searchParams.get("previewId");
    if (!previewId) throw new AppError("Välj en kopiering.");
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
    if (typeof previewId !== "string") throw new AppError("Förhandsgranska spellistan före kopiering.");

    const { store, session, owner, preview } = await openStoredPreview(previewId);
    const { direction, playlist, rows } = preview.data;
    assertDirectionAccess(session, direction);

    if (selections !== undefined) {
      const items = prepareTransfer(rows, selections);
      const transfer = startTransfer(items, preview.transfer);
      if (preview.transfer) return progressResponse(preview);
      const confirmed = store.save(preview, { transfer });
      if (confirmed) return progressResponse(confirmed);

      const current = store.read(previewId, owner);
      if (!current.transfer) throw new AppError("Låtvalen har ändrats. Bekräfta kopieringen igen.", 409);
      startTransfer(items, current.transfer);
      return progressResponse(current);
    }
    if (!preview.transfer) return progressResponse(preview);

    const targetProvider = directions[direction].target;
    const next = nextTransferWrite(preview.transfer, Date.now(), targetProvider === "youtube" ? 1 : undefined);
    if (!next) return progressResponse(preview);

    const target = session.demo
      ? demoTransferTarget(playlist.id, direction)
      : await providerAdapter(targetProvider, session).transfer();
    const claimed = store.save(preview, { transfer: next });
    if (!claimed) return progressResponse(store.read(previewId, owner));

    const transfer = await performTransferWrite(playlist.name, next, target);
    const saved = store.save(claimed, { transfer });
    return progressResponse(saved ?? store.read(previewId, owner));
  } catch (error) {
    return errorResponse(error);
  }
}
