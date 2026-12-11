import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AppError } from "./errors";
import { parseDirection, type TransferDirection } from "./direction";
import type { TransferJob } from "./transfer";
import type { PreviewResponse } from "./workflow-types";

export interface PreviewOwner {
  browserId: string | undefined;
  account: string;
}

export interface StoredPreview<Data = PreviewResponse, Job = TransferJob> {
  data: Data;
  transfer?: Job;
  revision: number;
}

const previewLifetimeMs = 30 * 60 * 1000;
const transferLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const maxDraftPreviews = 250;
const unavailable = () => new AppError("Förhandsgranskningen eller kopieringsstatusen är inte längre tillgänglig.", 409);

export class PreviewStore<
  Data extends { previewId: string; direction: TransferDirection } = PreviewResponse,
  Job = TransferJob,
> {
  private readonly database: DatabaseSync;

  constructor(filename: string, private readonly table: "previews" | "artist_previews" | "album_previews" = "previews") {
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    this.database = new DatabaseSync(filename);
    const expiryIndex = { previews: "preview_expiry", artist_previews: "artist_preview_expiry", album_previews: "album_preview_expiry" }[table];
    this.database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY NOT NULL,
        browser_id TEXT NOT NULL,
        account TEXT NOT NULL,
        data TEXT NOT NULL,
        transfer TEXT,
        revision INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS ${expiryIndex} ON ${table} (expires_at);
    `);
  }

  create(data: Omit<Data, "previewId">, browserId: string, account: string): Data {
    const now = Date.now();
    this.database.prepare(`DELETE FROM ${this.table} WHERE expires_at <= ?`).run(now);
    const count = this.database.prepare(`SELECT COUNT(*) AS count FROM ${this.table} WHERE transfer IS NULL`).get()?.count;
    if (Number(count) >= maxDraftPreviews) {
      throw new AppError("För många förhandsgranskningar är aktiva. Försök igen om en stund.", 503);
    }

    const preview = { ...data, previewId: randomUUID() } as Data;
    this.database.prepare(`
      INSERT INTO ${this.table} (id, browser_id, account, data, expires_at) VALUES (?, ?, ?, ?, ?)
    `).run(preview.previewId, browserId, account, JSON.stringify(preview), now + previewLifetimeMs);
    return preview;
  }

  read(id: string, { browserId, account }: PreviewOwner): StoredPreview<Data, Job> {
    const row = browserId && this.database.prepare(`
      SELECT data, transfer, revision FROM ${this.table}
      WHERE id = ? AND browser_id = ? AND account = ? AND expires_at > ?
    `).get(id, browserId, account, Date.now());
    if (!row) throw unavailable();
    return {
      data: JSON.parse(row.data as string) as Data,
      transfer: row.transfer === null ? undefined : JSON.parse(row.transfer as string) as Job,
      revision: Number(row.revision),
    };
  }

  readDirection(id: string, browserId: string | undefined): TransferDirection {
    const row = browserId && this.database.prepare(`
      SELECT json_extract(data, '$.direction') AS direction FROM ${this.table}
      WHERE id = ? AND browser_id = ? AND expires_at > ?
    `).get(id, browserId, Date.now());
    const direction = parseDirection(row && row.direction);
    if (!direction) throw unavailable();
    return direction;
  }

  isTargetOnly(id: string, browserId: string | undefined): boolean {
    if (!browserId) return false;
    return this.database.prepare(`SELECT json_extract(data, '$.targetOnly') AS target_only FROM ${this.table}
      WHERE id = ? AND browser_id = ? AND expires_at > ?`).get(id, browserId, Date.now())?.target_only === 1;
  }

  listTransfers(browserId: string | undefined): { data: Data; transfer: Job; account: string; expiresAt: number }[] {
    if (!browserId) return [];
    return this.database.prepare(`
      SELECT data, transfer, account, expires_at FROM ${this.table}
      WHERE browser_id = ? AND transfer IS NOT NULL AND expires_at > ?
      ORDER BY expires_at DESC, id LIMIT 100
    `).all(browserId, Date.now()).map((row) => ({
      data: JSON.parse(row.data as string) as Data,
      transfer: JSON.parse(row.transfer as string) as Job,
      account: String(row.account),
      expiresAt: Number(row.expires_at),
    }));
  }

  createRetry(
    parentId: string,
    owner: PreviewOwner,
    make: (entry: StoredPreview<Data, Job>) => Omit<Data, "previewId">,
  ): Data {
    if (!owner.browserId) throw unavailable();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.read(parentId, owner);
      const linked = current.transfer as (Job & { retryPreviewId?: string }) | undefined;
      if (linked?.retryPreviewId) {
        const row = this.database.prepare(`SELECT transfer FROM ${this.table} WHERE id = ? AND expires_at > ?`)
          .get(linked.retryPreviewId, Date.now());
        if (row?.transfer) throw new AppError("Den här överföringen har redan ett omförsök. Öppna det i historiken.", 409);
        if (row) {
          const draft = this.read(linked.retryPreviewId, owner).data;
          this.database.exec("COMMIT");
          return draft;
        }
      }
      const retry = this.create(make(current), owner.browserId, owner.account);
      if (!linked || !this.save(current, { transfer: { ...linked, retryPreviewId: retry.previewId } })) throw unavailable();
      this.database.exec("COMMIT");
      return retry;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  deleteDraft(entry: StoredPreview<Data, Job>, { browserId, account }: PreviewOwner): boolean {
    if (!browserId) return false;
    return this.database.prepare(`
      DELETE FROM ${this.table} WHERE id = ? AND browser_id = ? AND account = ? AND revision = ? AND transfer IS NULL
    `).run(entry.data.previewId, browserId, account, entry.revision).changes === 1;
  }

  save(
    entry: StoredPreview<Data, Job>, changes: { data?: Data; transfer?: Job },
  ): StoredPreview<Data, Job> | undefined {
    const now = Date.now();
    const updated = { ...entry, ...changes, revision: entry.revision + 1 };
    const expiry = now + (updated.transfer ? transferLifetimeMs : previewLifetimeMs);
    // Reserve each write with a compare-and-swap before calling the provider, even across Node processes.
    const result = this.database.prepare(`
      UPDATE ${this.table} SET data = COALESCE(?, data), transfer = COALESCE(?, transfer),
        expires_at = ?, revision = revision + 1
      WHERE id = ? AND revision = ? AND expires_at > ?
    `).run(
      changes.data ? JSON.stringify(changes.data) : null, changes.transfer ? JSON.stringify(changes.transfer) : null,
      expiry, entry.data.previewId, entry.revision, now,
    );
    if (result.changes === 1) return updated;
  }

  close(): void {
    this.database.close();
  }
}

let store: PreviewStore | undefined;

export function previewStore(): PreviewStore {
  return store ??= new PreviewStore(workflowDatabasePath());
}

export function workflowDatabasePath() {
  return resolve(process.env.MUSIC_TRANSFER_DB_PATH || ".data/music-transfer.sqlite");
}
