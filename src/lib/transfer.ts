import { AppError } from "./errors";
import type { PreviewRow, TransferItem, TransferResult } from "./workflow-types";

export interface TransferTarget {
  create(name: string): Promise<{ id: string; url?: string }>;
  append(playlistId: string, trackId: string): Promise<void>;
}

function isTransferItem(selection: unknown): selection is TransferItem {
  return typeof selection === "object" && selection !== null &&
    "position" in selection && Number.isInteger(selection.position) &&
    "trackId" in selection && (selection.trackId === null || typeof selection.trackId === "string");
}

export function prepareTransfer(rows: PreviewRow[], selections: unknown): TransferItem[] {
  const invalid = () => new AppError("Låtvalen stämmer inte med förhandsgranskningen.");
  if (!Array.isArray(selections) || selections.length !== rows.length) throw invalid();

  const selectedByPosition = new Map<number, string | null>();
  for (const selection of selections) {
    if (!isTransferItem(selection) || selectedByPosition.has(selection.position)) throw invalid();
    selectedByPosition.set(selection.position, selection.trackId);
  }

  return rows.map(({ position, candidates }) => {
    const trackId = selectedByPosition.get(position);
    if (trackId === undefined || (trackId !== null && !candidates.some((track) => track.id === trackId))) {
      throw invalid();
    }
    return { position, trackId };
  });
}

export async function copyPlaylist(
  name: string,
  items: TransferItem[],
  target: TransferTarget,
): Promise<TransferResult> {
  if (!items.some(({ trackId }) => trackId !== null)) {
    throw new AppError("Välj minst en låt att kopiera.");
  }

  const playlist = await target.create(name);
  const result: TransferResult = { name, copied: 0, skipped: 0, failed: 0, failures: [] };
  if (playlist.url) result.url = playlist.url;
  let blockedMessage: string | undefined;

  for (const { position, trackId } of items) {
    if (trackId === null) {
      result.skipped++;
      continue;
    }

    if (blockedMessage) {
      result.failures.push({ position, message: blockedMessage });
      continue;
    }

    try {
      await target.append(playlist.id, trackId);
      result.copied++;
    } catch (error) {
      const message = error instanceof AppError
        ? error.message
        : "Apple Music bekräftade inte att låten lades till.";
      result.failures.push({ position, message });
      if (!(error instanceof AppError) || error.status !== 422) {
        blockedMessage = "Låten kunde inte kopieras eftersom Apple Music stoppade överföringen.";
      }
    }
  }

  result.failed = result.failures.length;
  return result;
}
