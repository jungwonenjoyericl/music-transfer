import type { TransferProgress } from "./workflow-types";

export interface TransferHistoryEntry {
  progress: TransferProgress;
  expiresAt: number;
}

export interface TransferHistoryResponse {
  demo: boolean;
  transfers: TransferHistoryEntry[];
}
