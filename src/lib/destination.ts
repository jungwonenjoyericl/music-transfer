import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { providerAdapter } from "./catalog";
import { demoPlaylists, demoTransferTarget, readDemoPlaylist } from "./demo";
import { directions, getDirection, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { workflowDatabasePath } from "./preview-store";
import { WriteRejected, type TransferTarget } from "./transfer";
import type { Track } from "./types";
import type { WorkflowSession } from "./workflow-session";
import type { PlaylistDestination, PreviewRow, SourceTrack, TransferItem } from "./workflow-types";

let database: DatabaseSync | undefined;
function destinationDatabase() {
  if (database) return database;
  const path = workflowDatabasePath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  database = new DatabaseSync(path);
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS demo_destinations (
      owner TEXT NOT NULL, provider TEXT NOT NULL, id TEXT NOT NULL,
      name TEXT, tracks TEXT NOT NULL, expires_at INTEGER NOT NULL,
      PRIMARY KEY (owner, provider, id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS destination_locks (
      target TEXT PRIMARY KEY, lease TEXT NOT NULL, expires_at INTEGER NOT NULL
    ) STRICT;
  `);
  return database;
}

function reverse(direction: TransferDirection): TransferDirection {
  const { source, target } = directions[direction];
  return getDirection(target, source) as TransferDirection;
}

export async function getDestinationChoices(direction: TransferDirection, session: WorkflowSession, browserId?: string) {
  const { target } = directions[direction];
  if (!session.demo) return providerAdapter(target, session).playlists();
  const lists = demoPlaylists(reverse(direction));
  if (!browserId) return lists;
  const stored = destinationDatabase().prepare(`SELECT id, name, tracks FROM demo_destinations
    WHERE owner = ? AND provider = ? AND expires_at > ?`).all(browserId, target, Date.now());
  for (const entry of stored) {
    const added = (JSON.parse(String(entry.tracks)) as string[]).length;
    const list = lists.find(({ id }) => id === entry.id);
    if (list) list.trackCount = (list.trackCount ?? 0) + added;
    else if (entry.name) lists.push({ id: String(entry.id), name: String(entry.name), owner: "Demo library", trackCount: added });
  }
  return lists;
}

export async function getDestination(
  direction: TransferDirection, session: WorkflowSession, id: string, browserId?: string,
): Promise<{ destination: PlaylistDestination; tracks: SourceTrack[] }> {
  const { target } = directions[direction];
  if (!session.demo) {
    const { playlist, tracks } = await providerAdapter(target, session).read(id);
    let url: string | undefined;
    if (target === "spotify") url = `https://open.spotify.com/playlist/${encodeURIComponent(id)}`;
    if (target === "youtube") url = `https://music.youtube.com/playlist?list=${encodeURIComponent(id)}`;
    return { destination: { id: playlist.id, name: playlist.name, url }, tracks };
  }

  const existing = browserId && destinationDatabase().prepare(`SELECT name, tracks FROM demo_destinations
    WHERE owner = ? AND provider = ? AND id = ? AND expires_at > ?`).get(browserId, target, id, Date.now());
  const seed = existing && existing.name ? undefined : readDemoPlaylist(id, reverse(direction));
  const storedIds: string[] = existing ? JSON.parse(String(existing.tracks)) : [];
  const tracks: SourceTrack[] = [
    ...(seed?.tracks ?? []),
    ...storedIds.map((id) => ({ track: { id, title: "Demo track", artist: "Demo library", durationMs: null } })),
  ];
  return { destination: { id, name: seed?.playlist.name ?? String(existing && existing.name) }, tracks };
}

function recordingCode(isrc = "") {
  const code = isrc.toUpperCase().replace(/[-\s]/g, "");
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(code) ? code : "";
}

function currentTracks(tracks: SourceTrack[]) {
  const ids = new Set(tracks.flatMap(({ track }) => track.catalogId ? [track.id, track.catalogId] : [track.id]));
  const recordings = new Set(tracks.map(({ track }) => recordingCode(track.isrc)).filter(Boolean));
  return { ids, recordings };
}

function hasRecording(recording: Track, current: ReturnType<typeof currentTracks>) {
  const code = recordingCode(recording.isrc);
  return current.ids.has(recording.id) || Boolean(code && current.recordings.has(code));
}

export function annotateExistingRows(rows: PreviewRow[], tracks: SourceTrack[]): PreviewRow[] {
  const selections = rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
  const { presentPositions } = filterExistingSelections(rows, selections, tracks);
  const existing = new Set(presentPositions);
  return rows.map((row) => ({ ...row, alreadyPresent: existing.has(row.position) }));
}

export function filterExistingSelections(rows: PreviewRow[], items: TransferItem[], tracks: SourceTrack[]) {
  const current = currentTracks(tracks);
  const byPosition = new Map(rows.map((row) => [row.position, row]));
  const presentPositions: number[] = [];
  for (const { position, trackId } of items) {
    if (!trackId) continue;
    const candidate = byPosition.get(position)?.candidates.find(({ id }) => id === trackId);
    if (!candidate) continue;
    if (hasRecording(candidate, current)) presentPositions.push(position);
    else {
      current.ids.add(candidate.id);
      const code = recordingCode(candidate.isrc);
      if (code) current.recordings.add(code);
    }
  }
  const excluded = new Set(presentPositions);
  return { items: items.map((item) => excluded.has(item.position) ? { ...item, trackId: null } : item), alreadyPresent: excluded.size, presentPositions };
}

function ownerKey(direction: TransferDirection, session: WorkflowSession, browserId?: string) {
  if (session.demo) return browserId ?? "demo";
  const { target } = directions[direction];
  const connection = session.connections[target];
  const account = connection && ("userId" in connection ? connection.userId : connection.token);
  return createHash("sha256").update(account || session.account).digest("hex");
}

async function lockDestination<T>(target: string, action: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const lease = randomUUID();
  const database = destinationDatabase();
  database.prepare("DELETE FROM destination_locks WHERE expires_at <= ?").run(now);
  const claimed = database.prepare("INSERT OR IGNORE INTO destination_locks (target, lease, expires_at) VALUES (?, ?, ?)")
    .run(target, lease, now + 240_000);
  if (claimed.changes === 0) throw new WriteRejected("This playlist is already being updated. Try again in a moment.", 429, now + 5_000);
  try {
    return await action();
  } finally {
    database.prepare("DELETE FROM destination_locks WHERE target = ? AND lease = ?").run(target, lease);
  }
}

export async function playlistTransferTarget(
  direction: TransferDirection, session: WorkflowSession, sourceId: string, browserId?: string, existing = false,
): Promise<TransferTarget> {
  const { target } = directions[direction];
  const provider = session.demo ? demoTransferTarget(sourceId, direction) : await providerAdapter(target, session).transfer();
  const expiry = () => Date.now() + 30 * 24 * 60 * 60 * 1000;

  return {
    async create(name) {
      if (!session.demo || !browserId) return provider.create(name);
      const id = `demo-${target}-${randomUUID()}`;
      const database = destinationDatabase();
      database.prepare("DELETE FROM demo_destinations WHERE expires_at <= ?").run(Date.now());
      database.prepare("INSERT INTO demo_destinations (owner, provider, id, name, tracks, expires_at) VALUES (?, ?, ?, ?, '[]', ?)")
        .run(browserId, target, id, name, expiry());
      return { id };
    },
    async append(id, ids) {
      if (!existing && (!session.demo || !browserId)) return provider.append(id, ids);
      return lockDestination(`${target}:${ownerKey(direction, session, browserId)}:${id}`, async () => {
        let pending = ids;
        if (existing) {
          const { tracks } = await getDestination(direction, session, id, browserId).catch((error: unknown) => {
            if (error instanceof AppError) {
              const retryAt = error.status === 429 || error.status >= 500 ? Date.now() + 10_000 : undefined;
              throw new WriteRejected(error.message, error.status, retryAt);
            }
            throw new WriteRejected("The destination playlist could not be read before the update.", 503, Date.now() + 10_000);
          });
          const current = currentTracks(tracks);
          pending = ids.filter((id) => !current.ids.has(id));
        }
        if (pending.length === 0) return { alreadyPresent: ids.length };
        await provider.append(id, pending);
        if (session.demo && browserId) {
          const database = destinationDatabase();
          const stored = database.prepare("SELECT tracks FROM demo_destinations WHERE owner = ? AND provider = ? AND id = ?")
            .get(browserId, target, id);
          const previous: string[] = stored ? JSON.parse(String(stored.tracks)) : [];
          database.prepare(`INSERT INTO demo_destinations (owner, provider, id, tracks, expires_at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (owner, provider, id) DO UPDATE SET tracks=excluded.tracks, expires_at=excluded.expires_at`)
            .run(browserId, target, id, JSON.stringify([...previous, ...pending]), expiry());
        }
        return { alreadyPresent: ids.length - pending.length };
      });
    },
  };
}
