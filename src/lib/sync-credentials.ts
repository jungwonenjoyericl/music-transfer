import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { cookies } from "next/headers";
import { directions, type Provider, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { syncStore } from "./sync-store";

const providerCookies: Record<Provider, string[]> = {
  spotify: ["musictransfer-spotify-session"],
  apple: ["musictransfer-apple-token", "musictransfer-apple-storefront"],
  soundcloud: ["musictransfer-soundcloud-session"],
  youtube: ["musictransfer-youtube-session"],
};

interface Grant {
  id: string;
  name: string;
  value: string;
}

const background = new AsyncLocalStorage<Map<string, string>>();
const rotation = new AsyncLocalStorage<Grant>();
let schemaReady = false;

function encryptionKey(): Buffer | undefined {
  const value = process.env.MUSIC_TRANSFER_SYNC_KEY?.trim() ?? "";
  if (/^[a-f\d]{64}$/i.test(value)) return Buffer.from(value, "hex");
}

export function syncCredentialsConfigured(): boolean {
  return encryptionKey() !== undefined;
}

function database() {
  const { database } = syncStore();
  if (!schemaReady) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS sync_grants (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        sealed TEXT NOT NULL,
        touched_at INTEGER NOT NULL,
        rotator TEXT,
        rotation_until INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sync_grant_aliases (
        fingerprint TEXT PRIMARY KEY NOT NULL,
        grant_id TEXT NOT NULL REFERENCES sync_grants(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL
      ) STRICT;
    `);
    schemaReady = true;
  }
  return database;
}

function cipherKey(): Buffer {
  const key = encryptionKey();
  if (!key) throw new AppError("Schemalagd synk saknar en giltig krypteringsnyckel på servern.", 503);
  return key;
}

function seal(grant: Grant): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(), nonce);
  cipher.setAAD(Buffer.from(`${grant.id}\0${grant.name}`));
  const body = Buffer.concat([cipher.update(grant.value, "utf8"), cipher.final()]);
  return [nonce, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
}

function unseal(row: Record<string, unknown>): Grant | undefined {
  const id = String(row.id);
  const name = String(row.name);
  try {
    const [nonce, tag, body] = String(row.sealed).split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(), nonce);
    decipher.setAAD(Buffer.from(`${id}\0${name}`));
    decipher.setAuthTag(tag);
    return { id, name, value: Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8") };
  } catch {
    return undefined;
  }
}

function fingerprint(name: string, value: string): string {
  return createHash("sha256").update(name).update("\0").update(value).digest("hex");
}

function findByValue(name: string, value: string): Grant | undefined {
  const row = database().prepare(`
    SELECT grant.* FROM sync_grant_aliases AS alias JOIN sync_grants AS grant ON alias.grant_id = grant.id
    WHERE alias.fingerprint = ? AND grant.name = ?
  `).get(fingerprint(name, value), name);
  if (row) return unseal(row);
}

function findById(id: string): Grant | undefined {
  const row = database().prepare("SELECT * FROM sync_grants WHERE id = ?").get(id);
  if (row) return unseal(row);
}

function addAlias(grant: Grant): void {
  if (!grant.value) return;
  database().prepare("INSERT OR IGNORE INTO sync_grant_aliases (fingerprint, grant_id, created_at) VALUES (?, ?, ?)")
    .run(fingerprint(grant.name, grant.value), grant.id, Date.now());
}

function captureGrant(name: string, value: string): Grant {
  const db = database();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = findByValue(name, value);
    if (existing?.value) {
      db.prepare("UPDATE sync_grants SET touched_at = ? WHERE id = ?").run(Date.now(), existing.id);
      db.exec("COMMIT");
      return existing;
    }
    const grant = { id: randomUUID(), name, value };
    const alias = fingerprint(name, value);
    const prior = db.prepare("SELECT grant_id FROM sync_grant_aliases WHERE fingerprint = ?").get(alias);
    // A rotated deployment key requires renewed consent. Preserve the old row so other schedules fail closed.
    if (prior) db.prepare("DELETE FROM sync_grant_aliases WHERE fingerprint = ?").run(alias);
    db.prepare("INSERT INTO sync_grants (id, name, sealed, touched_at) VALUES (?, ?, ?, ?)")
      .run(grant.id, name, seal(grant), Date.now());
    addAlias(grant);
    db.exec("COMMIT");
    return grant;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function storeSyncGrants(direction: TransferDirection, readCookie: (name: string) => string | undefined): string[] {
  cipherKey();
  const { source, target } = directions[direction];
  return [...providerCookies[source], ...providerCookies[target]].map((name) => {
    const value = readCookie(name);
    if (!value) throw new AppError("Anslut båda tjänsterna igen innan du sparar schemat.", 401);
    return captureGrant(name, value).id;
  });
}

export async function captureSyncGrants(direction: TransferDirection): Promise<string[]> {
  const jar = await cookies();
  return storeSyncGrants(direction, (name) => jar.get(name)?.value);
}

export function withSyncGrants<T>(ids: string[], operation: () => Promise<T>): Promise<T> {
  const grants = ids.map(findById);
  if (grants.some((grant) => !grant?.value)) {
    throw new AppError("Förnya anslutningarna för att synken ska kunna fortsätta.", 401);
  }
  return background.run(new Map(grants.flatMap((grant) => grant ? [[grant.name, grant.id]] : [])), operation);
}

export function inSyncBackground(): boolean {
  return background.getStore() !== undefined;
}

async function activeGrant(name: string): Promise<Grant | undefined> {
  const active = background.getStore();
  if (active) {
    const id = active.get(name);
    return id ? findById(id) : undefined;
  }
  if (!syncCredentialsConfigured()) return;
  const value = (await cookies()).get(name)?.value;
  if (value) return findByValue(name, value);
}

export async function readSyncCookie(name: string): Promise<string | undefined> {
  const active = background.getStore();
  if (active) return (await activeGrant(name))?.value || undefined;
  const value = (await cookies()).get(name)?.value;
  if (!value || !syncCredentialsConfigured()) return value;
  return findByValue(name, value)?.value ?? value;
}

export function writeSyncCookie(name: string, value: string): boolean {
  const current = rotation.getStore();
  if (current?.name === name) {
    const updated = { ...current, value };
    const db = database();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE sync_grants SET sealed = ?, touched_at = ? WHERE id = ?").run(seal(updated), Date.now(), updated.id);
      addAlias(updated);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return inSyncBackground();
}

export async function withSyncRotation<T>(name: string, operation: () => Promise<T>): Promise<T> {
  const grant = await activeGrant(name);
  if (!grant) return operation();
  const db = database();
  const token = randomUUID();
  const timeout = Date.now() + 20_000;

  while (Date.now() < timeout) {
    const now = Date.now();
    const locked = db.prepare(`
      UPDATE sync_grants SET rotator = ?, rotation_until = ? WHERE id = ? AND rotation_until <= ? RETURNING *
    `).get(token, now + 60_000, grant.id, now);
    if (locked) {
      try {
        return await rotation.run(grant, operation);
      } finally {
        db.prepare("UPDATE sync_grants SET rotator = NULL, rotation_until = 0 WHERE id = ? AND rotator = ?").run(grant.id, token);
      }
    }
    await delay(120);
  }
  throw new AppError("En annan synk förnyar anslutningen. Försök igen om en stund.", 503);
}

export function cleanUnusedSyncGrants(): void {
  if (!syncCredentialsConfigured()) return;
  const db = database();
  const now = Date.now();
  db.prepare(`
    DELETE FROM sync_grants WHERE touched_at <= ? AND rotation_until <= ? AND NOT EXISTS (
      SELECT 1 FROM playlist_syncs, json_each(playlist_syncs.grant_ids) AS ref WHERE ref.value = sync_grants.id
    )
  `).run(now - 5 * 60_000, now);
  // Browser authorization cookies for these grants already expire after 24 hours.
  db.prepare(`
    DELETE FROM sync_grant_aliases WHERE created_at <= ? AND EXISTS (
      SELECT 1 FROM sync_grant_aliases AS latest WHERE latest.grant_id = sync_grant_aliases.grant_id
        AND latest.created_at > sync_grant_aliases.created_at
    )
  `).run(now - 24 * 3_600_000);
}
