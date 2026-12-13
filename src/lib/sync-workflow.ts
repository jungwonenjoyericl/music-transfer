import { catalogLookup, providerAdapter } from "./catalog";
import { isDemoMode } from "./config";
import { demoPlaylists, readDemoPlaylist } from "./demo";
import { filterExistingSelections, getDestination, getDestinationChoices, playlistTransferTarget } from "./destination";
import { directions, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { generatePreviewRows } from "./preview";
import { previewStore } from "./preview-store";
import { captureSyncGrants, syncCredentialsConfigured, withSyncGrants } from "./sync-credentials";
import { nextSyncAt, syncStore, syncView, type SyncClaim, type SyncSchedule } from "./sync-store";
import type { SyncInterval, SyncQueueItem, SyncState, SyncWrite } from "./sync-types";
import { transferProgress, WriteRejected } from "./transfer";
import { assertDirectionAccess, requireSession, type WorkflowSession } from "./workflow-session";
import type { PreviewRow, SourceTrack } from "./workflow-types";

const runBatchSize = 20;
const nextAttemptMs = 5 * 60_000;

export function syncAvailable(): boolean {
  return isDemoMode() || syncCredentialsConfigured();
}

function assertSyncAvailable(): void {
  if (!syncAvailable()) throw new AppError("Scheduled sync needs to be enabled on the server.", 503);
}

async function sourcePlaylist(direction: TransferDirection, session: WorkflowSession, id: string) {
  if (session.demo) return readDemoPlaylist(id, direction);
  return providerAdapter(directions[direction].source, session).read(id);
}

export async function syncChoices(direction: TransferDirection, browserId: string) {
  assertSyncAvailable();
  const session = await requireSession(direction);
  assertDirectionAccess(session, direction);
  const { source } = directions[direction];
  const [sources, destinations] = await Promise.all([
    session.demo ? demoPlaylists(direction) : providerAdapter(source, session).playlists(),
    getDestinationChoices(direction, session, browserId),
  ]);
  return { sources, destinations };
}

export async function createSync(
  browserId: string, direction: TransferDirection, sourceId: string, destinationId: string, intervalHours: SyncInterval,
) {
  assertSyncAvailable();
  const session = await requireSession(direction);
  assertDirectionAccess(session, direction);
  const [{ playlist, tracks }, { destination }] = await Promise.all([
    sourcePlaylist(direction, session, sourceId),
    getDestination(direction, session, destinationId, browserId),
  ]);
  // Hold back fixture tracks so the first demo check can show both additions and review.
  const baseline = session.demo ? tracks.filter(({ track }, index) => !/-0[45]$/.test(track.id) && index < tracks.length - 2) : tracks;
  const grantIds = session.demo ? [] : await captureSyncGrants(direction);
  const definition = {
    demo: session.demo, direction, sourceId: playlist.id, sourceName: playlist.name,
    destinationId: destination.id, destinationName: destination.name, destinationUrl: destination.url, intervalHours,
  };
  const state = { seen: [...new Set(baseline.map(({ track }) => track.id))], queue: [], copied: 0 };
  return syncStore().create(browserId, session.account, definition, state, grantIds);
}

export async function scheduleSession(schedule: SyncSchedule): Promise<WorkflowSession> {
  const { direction, demo } = schedule.definition;
  const session = await requireSession(direction);
  if (session.account !== schedule.account || session.demo !== demo) {
    throw new AppError("Connect the original accounts for this sync.", 403);
  }
  assertDirectionAccess(session, direction);
  return session;
}

export async function renewSync(schedule: SyncSchedule): Promise<void> {
  await scheduleSession(schedule);
  const grantIds = schedule.definition.demo ? [] : await captureSyncGrants(schedule.definition.direction);
  syncStore().reconnect(schedule, grantIds);
}

function isrcCode(isrc = ""): string {
  const code = isrc.toUpperCase().replace(/[-\s]/g, "");
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(code) ? code : "";
}

function exactCandidate(row: PreviewRow) {
  const code = isrcCode(row.track.isrc);
  if (!code || row.status !== "confident") return;
  return row.candidates.find((candidate) => candidate.id === row.selectedId && isrcCode(candidate.isrc) === code);
}

function enqueue(state: SyncState, additions: SyncQueueItem[], examined: SourceTrack[]): SyncState {
  return {
    ...state,
    seen: [...new Set([...state.seen, ...examined.map(({ track }) => track.id)])],
    queue: [...state.queue, ...additions],
  };
}

function foundDestination(item: SyncWrite, tracks: SourceTrack[]): boolean {
  return tracks.some(({ track }) => track.id === item.targetId || track.catalogId === item.targetId ||
    Boolean(item.targetIsrc && isrcCode(track.isrc) === item.targetIsrc));
}

function reconcileWrite(claim: SyncClaim, tracks: SourceTrack[]): void {
  if (!claim.state.write) return;
  const unconfirmed = claim.state.write.filter((item) => !foundDestination(item, tracks));
  const present = claim.state.write.length - unconfirmed.length;
  const next = enqueue(claim.state, unconfirmed.map(({ source }) => ({ source, unconfirmed: true })), claim.state.write.map(({ source }) => source));
  syncStore().checkpoint(claim, {
    ...next, write: undefined, copied: next.copied + present,
    message: unconfirmed.length ? "The destination did not confirm a write. Check the destination playlist before reviewing those tracks." : undefined,
  });
}

function reconcileDraft(claim: SyncClaim) {
  const { draft } = claim.state;
  if (!draft) return;
  const owner = { browserId: claim.browserId, account: claim.account };
  let entry: ReturnType<ReturnType<typeof previewStore>["read"]>;
  try {
    entry = previewStore().read(draft.id, owner);
  } catch (error) {
    if (!(error instanceof AppError) || error.status !== 409) throw error;
    syncStore().checkpoint(claim, { ...claim.state, draft: undefined });
    return;
  }
  const job = entry.transfer;
  if (!job) return entry.data.previewId;
  const progress = transferProgress(entry.data, job);
  if (progress.state !== "completed" && progress.state !== "interrupted") return entry.data.previewId;

  const accepted = new Set(job.tracks.slice(0, job.cursor).map(({ position }) => position));
  for (const { position } of job.failures) accepted.delete(position);
  for (const position of job.initiallyPresentPositions ?? []) accepted.add(position);
  const requested = new Set((job.requestedTracks ?? job.tracks).map(({ position }) => position));
  const resolved = new Set(draft.sourceIds.filter((_, position) => accepted.has(position) || !requested.has(position)));
  const unconfirmed = new Set(job.tracks.slice(job.cursor, job.cursor + progress.result.unconfirmed).map(({ position }) => draft.sourceIds[position]));
  const queue = claim.state.queue.filter(({ source }) => !resolved.has(source.track.id)).map((item) => (
    unconfirmed.has(item.source.track.id) ? { ...item, unconfirmed: true } : item
  ));
  syncStore().checkpoint(claim, { ...claim.state, queue, draft: undefined });
}

async function scanAdditions(claim: SyncClaim, session: WorkflowSession): Promise<void> {
  const { direction, sourceId, destinationId } = claim.definition;
  const [{ tracks: sourceTracks }, initialDestination, lookup, target] = await Promise.all([
    sourcePlaylist(direction, session, sourceId),
    getDestination(direction, session, destinationId, claim.browserId),
    catalogLookup(direction, session),
    playlistTransferTarget(direction, session, sourceId, claim.browserId, true),
  ]);
  reconcileDraft(claim);
  reconcileWrite(claim, initialDestination.tracks);
  const seen = new Set(claim.state.seen);
  const additions = sourceTracks.filter(({ track }) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
  const destinationTracks = [...initialDestination.tracks];
  const batchSize = directions[direction].target === "youtube" ? 1 : runBatchSize;
  for (let start = 0; start < additions.length; start += batchSize) {
    const batch = additions.slice(start, start + batchSize);
    syncStore().checkpoint(claim, claim.state);
    const rows = await generatePreviewRows(batch, lookup);
    const candidates = rows.map(exactCandidate);
    const { items } = filterExistingSelections(rows, candidates.map((candidate, position) => ({
      position, trackId: candidate?.id ?? null,
    })), destinationTracks);
    const queue = batch.filter((_, position) => !candidates[position]).map((source) => ({ source }));
    const write = items.flatMap(({ position, trackId }): SyncWrite[] => trackId ? [{
      source: batch[position], targetId: trackId, targetIsrc: isrcCode(candidates[position]?.isrc),
    }] : []);
    const examined = batch.filter((source) => !write.some((item) => item.source === source));
    syncStore().checkpoint(claim, { ...enqueue(claim.state, queue, examined), write: write.length ? write : undefined });
    if (!write.length) continue;

    try {
      const result = await target.append(destinationId, write.map(({ targetId }) => targetId));
      const copied = write.length - (result?.alreadyPresent ?? 0);
      destinationTracks.push(...write.map(({ targetId, targetIsrc, source }) => ({
        track: { ...source.track, id: targetId, catalogId: undefined, isrc: targetIsrc },
      })));
      const next = enqueue(claim.state, [], write.map(({ source }) => source));
      syncStore().checkpoint(claim, { ...next, copied: next.copied + copied, write: undefined });
    } catch (error) {
      if (!(error instanceof WriteRejected)) throw error;
      if (error.status === 422) {
        const next = enqueue(claim.state, write.map(({ source }) => ({ source })), write.map(({ source }) => source));
        syncStore().checkpoint(claim, { ...next, write: undefined });
        continue;
      }
      // A definite rejection allows the next scheduled check to reconsider these tracks.
      syncStore().checkpoint(claim, { ...claim.state, write: undefined });
      throw error;
    }
  }
}

export async function runSync(schedule: SyncSchedule, automatic: boolean): Promise<void> {
  if (schedule.definition.demo !== isDemoMode() || !syncAvailable()) return;
  const foreground = automatic ? undefined : await scheduleSession(schedule);
  const claim = syncStore().claim(schedule.id, schedule.browserId, automatic);
  if (!claim) {
    if (automatic) return;
    throw new AppError("A sync check is already running.", 409);
  }
  const started = Date.now();
  let nextRunAt = nextSyncAt(claim.definition, started);
  let enabled = claim.enabled;
  try {
    syncStore().checkpoint(claim, { ...claim.state, message: undefined, reconnect: undefined });
    if (foreground) await scanAdditions(claim, foreground);
    else if (claim.definition.demo) await scanAdditions(claim, { demo: true, account: "demo" });
    else {
      await withSyncGrants(claim.grantIds, async () => {
        const session = await scheduleSession(claim);
        await scanAdditions(claim, session);
      });
    }
    syncStore().checkpoint(claim, { ...claim.state, lastRunAt: started });
  } catch (error) {
    const reconnect = error instanceof AppError && (error.status === 401 || error.status === 403);
    enabled &&= !reconnect;
    nextRunAt = error instanceof WriteRejected && error.retryAt ? error.retryAt : started + nextAttemptMs;
    const message = claim.state.write
      ? "The destination did not confirm the write. The next check will read the destination playlist before proceeding."
      : error instanceof AppError ? error.message : "The sync could not finish. It will run again shortly.";
    syncStore().checkpoint(claim, { ...claim.state, reconnect, message, lastRunAt: started });
  } finally {
    syncStore().release(claim, { enabled, nextRunAt });
  }
}

export async function openSyncReview(schedule: SyncSchedule): Promise<string> {
  const session = await scheduleSession(schedule);
  const claim = syncStore().claim(schedule.id, schedule.browserId, false);
  if (!claim) throw new AppError("A sync check is already running. Try again in a moment.", 409);
  try {
    const draftId = reconcileDraft(claim);
    if (draftId) return draftId;
    const { queue } = claim.state;
    if (!queue.length) throw new AppError("All tracks in the review queue have been processed.", 409);
    const { direction, sourceId, sourceName, destinationId } = claim.definition;
    const [{ destination }, lookup] = await Promise.all([
      getDestination(direction, session, destinationId, schedule.browserId), catalogLookup(direction, session),
    ]);
    const matches = await generatePreviewRows(queue.map(({ source }) => source), lookup);
    const rows = matches.map((row): PreviewRow => row.status === "unavailable" ? row : {
      ...row, status: row.status === "missing" ? "missing" : "uncertain", selectedId: null,
    });
    const data = previewStore().create({ direction, destination, playlist: { id: sourceId, name: sourceName }, rows }, schedule.browserId, schedule.account);
    syncStore().checkpoint(claim, { ...claim.state, draft: { id: data.previewId, sourceIds: queue.map(({ source }) => source.track.id) } });
    return data.previewId;
  } finally {
    syncStore().release(claim);
  }
}

export async function clearSyncQueue(schedule: SyncSchedule): Promise<void> {
  await scheduleSession(schedule);
  const claim = syncStore().claim(schedule.id, schedule.browserId, false);
  if (!claim) throw new AppError("Wait for the sync to finish before clearing the review queue.", 409);
  try {
    const draftId = reconcileDraft(claim);
    if (draftId) {
      const owner = { browserId: schedule.browserId, account: schedule.account };
      const entry = previewStore().read(draftId, owner);
      if (!previewStore().deleteDraft(entry, owner)) {
        throw new AppError("Finish the open transfer before clearing the queue.", 409);
      }
    }
    syncStore().checkpoint(claim, { ...claim.state, queue: [], draft: undefined });
  } finally {
    syncStore().release(claim);
  }
}

export async function visibleSyncs(browserId: string) {
  const store = syncStore();
  const demo = isDemoMode();
  store.renewOwner(browserId);
  const byDirection = new Map<TransferDirection, ReturnType<typeof requireSession>>();
  const owned = store.list(browserId).filter(({ definition }) => definition.demo === demo);
  const views = await Promise.all(owned.map(async (schedule) => {
    if (!demo) {
      const { direction } = schedule.definition;
      let credentials = byDirection.get(direction);
      if (!credentials) {
        credentials = requireSession(direction);
        byDirection.set(direction, credentials);
      }
      try {
        if ((await credentials).account !== schedule.account) return;
      } catch (error) {
        if (!(error instanceof AppError) || ![401, 503].includes(error.status)) throw error;
        return {
          ...syncView(schedule),
          locked: true,
          sourceId: "", sourceName: "Source playlist", destinationId: "", destinationName: "Destination playlist",
          destinationUrl: undefined, pending: 0, unconfirmed: 0, copied: 0, message: undefined,
        };
      }
    }
    if (schedule.state.draft) {
      const claim = store.claim(schedule.id, browserId, false);
      if (claim) {
        try {
          reconcileDraft(claim);
          return syncView({ ...claim, leaseUntil: 0 });
        } finally {
          store.release(claim);
        }
      }
    }
    return syncView(schedule);
  }));
  return views.filter((view) => view !== undefined);
}
