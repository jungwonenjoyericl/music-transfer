import { AppError } from "./errors";
import type { PreviewResponse, PreviewRow, TransferItem, TransferProgress } from "./workflow-types";

interface DestinationPlaylist {
  id: string;
  url?: string;
}

export interface TransferTarget {
  create(name: string): Promise<DestinationPlaylist>;
  append(playlistId: string, trackIds: string[]): Promise<void | { alreadyPresent: number }>;
}

// Only use this for a response that establishes that the write was rejected.
export class WriteRejected extends AppError {
  constructor(message: string, status: number, readonly retryAt?: number) {
    super(message, status);
  }
}

export function rateLimitRetryAt(response: Response, now = Date.now()): number {
  const value = response.headers.get("Retry-After");
  const retryAt = value && /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value ?? "");
  return Number.isFinite(retryAt) ? Math.max(now + 1000, retryAt) : now + 5000;
}

type SelectedTrack = { position: number; trackId: string };
type PendingWrite = { status: "running"; count: number; expiresAt: number };
type TransferState =
  | { status: "pending" }
  | PendingWrite
  | { status: "paused"; message: string; retryAt?: number }
  | { status: "completed" }
  | { status: "interrupted"; message: string; unconfirmed: number };

export interface TransferJob {
  tracks: SelectedTrack[];
  skipped: number;
  cursor: number;
  singleTrackUntil: number;
  failures: { position: number; message: string }[];
  destination?: DestinationPlaylist;
  alreadyPresent?: number;
  initiallyPresentPositions?: number[];
  requestedTracks?: SelectedTrack[];
  retryPreviewId?: string;
  state: TransferState;
}

type ActiveTransferWrite = TransferJob & { state: PendingWrite };

const batchSize = 50;
const writeTimeoutMs = 90_000;

function isTransferItem(selection: unknown): selection is TransferItem {
  return typeof selection === "object" && selection !== null &&
    "position" in selection && Number.isInteger(selection.position) &&
    "trackId" in selection && (selection.trackId === null || typeof selection.trackId === "string");
}

export function prepareTransfer(rows: PreviewRow[], selections: unknown): TransferItem[] {
  const invalid = () => new AppError("The track selections do not match the preview.");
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

export function startTransfer(
  items: TransferItem[],
  existing?: TransferJob,
  options?: { destination: DestinationPlaylist; presentPositions: number[] },
): TransferJob {
  const requested = items.filter((item): item is SelectedTrack => item.trackId !== null);
  if (existing) {
    if (JSON.stringify(requested) !== JSON.stringify(existing.requestedTracks ?? existing.tracks)) {
      throw new AppError("A transfer has already started with different track selections.", 409);
    }
    return existing;
  }

  const present = new Set(options?.presentPositions);
  const tracks = options ? requested.filter(({ position }) => !present.has(position)) : requested;
  if (tracks.length === 0 && present.size === 0) throw new AppError("Select at least one track to copy.");
  return {
    tracks,
    skipped: items.length - requested.length,
    cursor: 0,
    singleTrackUntil: 0,
    failures: [],
    ...(options && { destination: options.destination, alreadyPresent: present.size, initiallyPresentPositions: options.presentPositions, requestedTracks: requested }),
    state: { status: tracks.length ? "pending" : "completed" },
  };
}

export function nextTransferWrite(job: TransferJob, now = Date.now(), limitPerWrite = batchSize): ActiveTransferWrite | undefined {
  const { state, cursor } = job;
  if (state.status !== "pending" && state.status !== "paused") return;
  if (state.status === "paused" && state.retryAt && state.retryAt > now) return;

  // A zero-size write creates the destination. Subsequent writes use its saved ID.
  const limit = cursor < job.singleTrackUntil ? 1 : limitPerWrite;
  const count = job.destination ? Math.min(limit, job.tracks.length - cursor) : 0;
  return { ...job, state: { status: "running", count, expiresAt: now + writeTimeoutMs } };
}

function advance(job: TransferJob, count: number): TransferJob {
  const cursor = job.cursor + count;
  return { ...job, cursor, state: { status: cursor === job.tracks.length ? "completed" : "pending" } };
}

export async function performTransferWrite(
  name: string,
  job: ActiveTransferWrite,
  target: TransferTarget,
): Promise<TransferJob> {
  const { cursor, destination, tracks, state: { count } } = job;

  try {
    if (!destination) {
      return { ...job, destination: await target.create(name), state: { status: "pending" } };
    }
    const outcome = await target.append(destination.id, tracks.slice(cursor, cursor + count).map(({ trackId }) => trackId));
    return advance(outcome?.alreadyPresent ? {
      ...job, alreadyPresent: (job.alreadyPresent ?? 0) + outcome.alreadyPresent,
    } : job, count);
  } catch (error) {
    if (error instanceof WriteRejected) {
      if (error.status === 422 && destination) {
        if (count > 1) {
          // A rejected batch can be retried one track at a time without repeating a successful write.
          return { ...job, singleTrackUntil: cursor + count, state: { status: "pending" } };
        }
        const failures = [...job.failures, { position: tracks[cursor].position, message: error.message }];
        return advance({ ...job, failures }, 1);
      }

      const { message, retryAt, status } = error;
      if (status === 401 || status === 403 || retryAt !== undefined) {
        return { ...job, state: { status: "paused", message, retryAt } };
      }
      return { ...job, state: { status: "interrupted", message, unconfirmed: 0 } };
    }

    return { ...job, state: { status: "interrupted", message: unconfirmedMessage, unconfirmed: count } };
  }
}

const unconfirmedMessage = "The destination did not confirm the write. Check the playlist there before starting another transfer.";

export function transferProgress(preview: PreviewResponse, job: TransferJob, now = Date.now()): TransferProgress {
  const { state } = job;
  const current = state.status === "running" && state.expiresAt <= now
    ? { status: "interrupted" as const, message: unconfirmedMessage, unconfirmed: state.count }
    : state;
  const unconfirmed = current.status === "interrupted" ? current.unconfirmed : 0;
  const canRetry = current.status === "completed" && retryRows(preview, job).length > 0;
  return {
    previewId: preview.previewId,
    direction: preview.direction,
    ...(preview.targetOnly && { targetOnly: true as const }),
    state: current.status,
    message: "message" in current ? current.message : undefined,
    retryAt: current.status === "paused" ? current.retryAt : undefined,
    result: {
      name: preview.playlist.name,
      copied: job.cursor - job.failures.length - (job.alreadyPresent ?? 0) + (job.initiallyPresentPositions?.length ?? 0),
      skipped: job.skipped,
      failed: job.failures.length,
      remaining: job.tracks.length - job.cursor - unconfirmed,
      unconfirmed,
      failures: job.failures.map((failure) => ({ ...failure, title: preview.rows[failure.position]?.track.title })),
      url: job.destination?.url,
      ...(job.alreadyPresent ? { alreadyPresent: job.alreadyPresent } : {}),
      ...(canRetry ? { canRetry } : {}),
      ...(preview.destination && { destinationName: preview.destination.name }),
      ...(preview.savedSongsDestination === "library" && { library: true }),
    },
  };
}

export function retryRows(preview: PreviewResponse, job: TransferJob): PreviewRow[] {
  const confirmed = new Set(job.tracks.map(({ position }) => position));
  const failed = new Set(job.failures.map(({ position }) => position));
  const existing = new Set(job.initiallyPresentPositions);
  return preview.rows.filter((row) => row.status !== "unavailable" && !existing.has(row.position)
    && (!confirmed.has(row.position) || failed.has(row.position)))
    .map((row, position) => ({ ...row, position, selectedId: null }));
}
