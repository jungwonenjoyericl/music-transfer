import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AppError } from "./errors";
import { workflowDatabasePath } from "./preview-store";
import { syncOwnershipMs, type SyncDefinition, type SyncState, type SyncView } from "./sync-types";

export interface SyncSchedule {
  id: string;
  browserId: string;
  account: string;
  definition: SyncDefinition;
  state: SyncState;
  enabled: boolean;
  nextRunAt: number;
  leaseUntil: number;
  grantIds: string[];
}

export interface SyncClaim extends SyncSchedule {
  lease: string;
}

const leaseMs = 5 * 60_000;

function decode(row: Record<string, unknown>): SyncSchedule {
  return {
    id: String(row.id),
    browserId: String(row.browser_id),
    account: String(row.account),
    definition: JSON.parse(String(row.definition)) as SyncDefinition,
    state: JSON.parse(String(row.state)) as SyncState,
    enabled: row.enabled === 1,
    nextRunAt: Number(row.next_run_at),
    leaseUntil: Number(row.lease_until),
    grantIds: JSON.parse(String(row.grant_ids)) as string[],
  };
}

export function openSyncDatabase(): DatabaseSync {
  const path = workflowDatabasePath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(path);
  database.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;`);
  return database;
}

export function nextSyncAt(definition: SyncDefinition, now = Date.now()): number {
  return now + definition.intervalHours * 3_600_000;
}

export function syncView(schedule: SyncSchedule, now = Date.now()): SyncView {
  const { definition, state, id, enabled, leaseUntil, nextRunAt } = schedule;
  return {
    ...definition,
    id,
    enabled,
    running: leaseUntil > now,
    nextRunAt: enabled ? nextRunAt : undefined,
    lastRunAt: state.lastRunAt,
    message: state.message,
    reconnect: state.reconnect === true,
    copied: state.copied,
    pending: state.queue.length,
    unconfirmed: state.queue.filter(({ unconfirmed }) => unconfirmed).length,
  };
}

class SyncStore {
  readonly database = openSyncDatabase();

  constructor() {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS playlist_syncs (
        id TEXT PRIMARY KEY NOT NULL,
        browser_id TEXT NOT NULL,
        account TEXT NOT NULL,
        definition TEXT NOT NULL,
        state TEXT NOT NULL,
        grant_ids TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        next_run_at INTEGER NOT NULL,
        lease TEXT,
        lease_until INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        owner_until INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS sync_due ON playlist_syncs (enabled, next_run_at, lease_until);
      CREATE INDEX IF NOT EXISTS sync_owner ON playlist_syncs (browser_id, created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS sync_pair ON playlist_syncs (
        browser_id, account, json_extract(definition, '$.direction'),
        json_extract(definition, '$.sourceId'), json_extract(definition, '$.destinationId')
      );
    `);
  }

  create(browserId: string, account: string, definition: SyncDefinition, state: SyncState, grantIds: string[]): SyncSchedule {
    const id = randomUUID();
    const now = Date.now();
    const outcome = this.database.prepare(`
      INSERT INTO playlist_syncs (id, browser_id, account, definition, state, grant_ids, enabled, next_run_at, created_at, owner_until)
      SELECT ?, ?, ?, ?, ?, ?, 1, ?, ?, ? WHERE (
        SELECT COUNT(*) FROM playlist_syncs WHERE browser_id = ?
      ) < 20 ON CONFLICT DO NOTHING
    `).run(id, browserId, account, JSON.stringify(definition), JSON.stringify(state), JSON.stringify(grantIds), nextSyncAt(definition, now), now, now + syncOwnershipMs, browserId);
    if (!outcome.changes) throw new AppError("This sync already exists or the 20-schedule limit has been reached.", 409);
    return this.read(id, browserId);
  }

  read(id: string, browserId: string): SyncSchedule {
    const row = this.database.prepare("SELECT * FROM playlist_syncs WHERE id = ? AND browser_id = ?").get(id, browserId);
    if (!row) throw new AppError("This sync is unavailable in this browser.", 404);
    return decode(row);
  }

  list(browserId: string): SyncSchedule[] {
    return this.database.prepare("SELECT * FROM playlist_syncs WHERE browser_id = ? ORDER BY created_at DESC").all(browserId).map(decode);
  }

  renewOwner(browserId: string): void {
    this.database.prepare("UPDATE playlist_syncs SET owner_until = ? WHERE browser_id = ?").run(Date.now() + syncOwnershipMs, browserId);
  }

  cleanExpiredOwners(now = Date.now()): void {
    this.database.prepare("DELETE FROM playlist_syncs WHERE owner_until <= ? AND lease_until <= ?").run(now, now);
  }

  due(demo: boolean, now = Date.now()): SyncSchedule[] {
    return this.database.prepare(`
      SELECT * FROM playlist_syncs WHERE enabled = 1 AND next_run_at <= ? AND lease_until <= ?
        AND owner_until > ? AND json_extract(definition, '$.demo') = ? ORDER BY next_run_at LIMIT 4
    `).all(now, now, now, Number(demo)).map(decode);
  }

  claim(id: string, browserId: string, automatic: boolean, now = Date.now()): SyncClaim | undefined {
    const lease = randomUUID();
    const row = this.database.prepare(`
      UPDATE playlist_syncs SET lease = ?, lease_until = ? WHERE id = ? AND browser_id = ? AND lease_until <= ?
        AND (? = 0 OR (enabled = 1 AND next_run_at <= ?)) RETURNING *
    `).get(lease, now + leaseMs, id, browserId, now, Number(automatic), now);
    if (row) return { ...decode(row), lease };
  }

  checkpoint(claim: SyncClaim, state: SyncState, now = Date.now()): void {
    const outcome = this.database.prepare(`
      UPDATE playlist_syncs SET state = ?, lease_until = ? WHERE id = ? AND lease = ? AND lease_until > ?
    `).run(JSON.stringify(state), now + leaseMs, claim.id, claim.lease, now);
    if (!outcome.changes) throw new AppError("Another process took over the sync.", 409);
    claim.state = state;
  }

  release(claim: SyncClaim, options: { nextRunAt?: number; enabled?: boolean } = {}): void {
    this.database.prepare(`
      UPDATE playlist_syncs SET lease = NULL, lease_until = 0,
        next_run_at = COALESCE(?, next_run_at), enabled = COALESCE(?, enabled)
      WHERE id = ? AND lease = ?
    `).run(options.nextRunAt ?? null, options.enabled === undefined ? null : Number(options.enabled), claim.id, claim.lease);
  }

  setEnabled(schedule: SyncSchedule, enabled: boolean): void {
    const outcome = this.database.prepare(`
      UPDATE playlist_syncs SET enabled = ?, next_run_at = ? WHERE id = ? AND browser_id = ? AND lease_until <= ?
    `).run(Number(enabled), nextSyncAt(schedule.definition), schedule.id, schedule.browserId, Date.now());
    if (!outcome.changes) throw new AppError("Wait for the sync to finish before changing the schedule.", 409);
  }

  reconnect(schedule: SyncSchedule, grantIds: string[]): void {
    const outcome = this.database.prepare(`
      UPDATE playlist_syncs SET grant_ids = ?, enabled = 1, next_run_at = ?,
        state = json_remove(state, '$.message', '$.reconnect')
      WHERE id = ? AND browser_id = ? AND lease_until <= ?
    `).run(JSON.stringify(grantIds), Date.now(), schedule.id, schedule.browserId, Date.now());
    if (!outcome.changes) throw new AppError("Wait for the sync to finish before renewing the connections.", 409);
  }

  remove(schedule: SyncSchedule): void {
    const outcome = this.database.prepare(`DELETE FROM playlist_syncs WHERE id = ? AND browser_id = ? AND lease_until <= ?`)
      .run(schedule.id, schedule.browserId, Date.now());
    if (!outcome.changes) throw new AppError("Wait for the sync to finish before deleting the schedule.", 409);
  }
}

let store: SyncStore | undefined;
export function syncStore(): SyncStore {
  return store ??= new SyncStore();
}
