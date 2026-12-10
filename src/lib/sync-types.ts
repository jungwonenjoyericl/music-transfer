import type { TransferDirection } from "./direction";
import type { SourceTrack } from "./workflow-types";

export const syncOwnershipMs = 30 * 24 * 3_600_000;
export const syncIntervals = [1, 24, 168] as const;
export type SyncInterval = typeof syncIntervals[number];

export interface SyncDefinition {
  direction: TransferDirection;
  sourceId: string;
  sourceName: string;
  destinationId: string;
  destinationName: string;
  destinationUrl?: string;
  intervalHours: SyncInterval;
  demo: boolean;
}

export interface SyncQueueItem {
  source: SourceTrack;
  unconfirmed?: boolean;
}

export interface SyncWrite {
  source: SourceTrack;
  targetId: string;
  targetIsrc?: string;
}

export interface SyncState {
  seen: string[];
  queue: SyncQueueItem[];
  copied: number;
  lastRunAt?: number;
  message?: string;
  reconnect?: boolean;
  draft?: { id: string; sourceIds: string[] };
  write?: SyncWrite[];
}

export interface SyncView extends SyncDefinition {
  id: string;
  enabled: boolean;
  running: boolean;
  nextRunAt?: number;
  lastRunAt?: number;
  message?: string;
  reconnect: boolean;
  locked?: boolean;
  copied: number;
  pending: number;
  unconfirmed: number;
}

export interface SyncResponse {
  demo: boolean;
  available: boolean;
  schedules: SyncView[];
}
