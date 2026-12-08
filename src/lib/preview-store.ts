import { randomUUID } from "node:crypto";
import { AppError } from "./errors";
import type { PreviewResponse, TransferResult } from "./workflow-types";

type TransferState =
  | { status: "ready" }
  | { status: "running"; selectionKey: string }
  | { status: "completed"; selectionKey: string; result: TransferResult }
  | { status: "failed"; selectionKey: string; error: AppError };

interface StoredPreview extends PreviewResponse {
  browserId: string;
  account: string;
  expiresAt: number;
  transfer: TransferState;
}

const ttlMs = 30 * 60 * 1000;
const maxPreviews = 250;
const runtime = globalThis as typeof globalThis & { musicTransferPreviews?: Map<string, StoredPreview> };
// Next can load each route in its own module bundle within the same Node process.
const previews = runtime.musicTransferPreviews ??= new Map<string, StoredPreview>();

export function storePreview(
  data: Omit<PreviewResponse, "previewId">,
  browserId: string,
  account: string,
): PreviewResponse {
  for (const [id, entry] of previews) {
    if (entry.transfer.status !== "running" && entry.expiresAt <= Date.now()) previews.delete(id);
  }
  if (previews.size >= maxPreviews) {
    throw new AppError("För många förhandsgranskningar är aktiva. Försök igen om en stund.", 503);
  }

  const preview = { ...data, previewId: randomUUID() };
  previews.set(preview.previewId, {
    ...preview,
    browserId,
    account,
    expiresAt: Date.now() + ttlMs,
    transfer: { status: "ready" },
  });
  return preview;
}

export function readPreview(id: string, browserId: string | undefined, account: string): StoredPreview {
  const preview = previews.get(id);
  if (!preview || preview.browserId !== browserId || preview.account !== account ||
      (preview.expiresAt <= Date.now() && preview.transfer.status !== "running")) {
    throw new AppError("Förhandsgranskningen har gått ut. Förhandsgranska spellistan igen.", 409);
  }
  return preview;
}

export function setTransferState(preview: StoredPreview, transfer: TransferState): void {
  preview.transfer = transfer;
  preview.expiresAt = Date.now() + ttlMs;
}
