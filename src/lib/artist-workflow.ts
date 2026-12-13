import { resolve } from "node:path";
import { artistCatalog } from "./artist-catalog";
import type { Artist, ArtistPreview, ArtistPreviewRow, ArtistProgress, ArtistResultRow } from "./artist-types";
import { directions, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { normalizeText } from "./matching";
import { PreviewStore, type StoredPreview } from "./preview-store";
import { WriteRejected } from "./transfer";
import { browserSessionId, requireSession } from "./workflow-session";

interface ArtistDraft extends ArtistPreview {
  followingIds: string[];
}

type ArtistState =
  | { status: "pending" | "completed" }
  | { status: "running"; position: number; expiresAt: number }
  | { status: "paused"; message: string; retryAt?: number }
  | { status: "interrupted"; message: string };

export interface ArtistJob {
  selections: (string | null)[];
  rows: ArtistResultRow[];
  state: ArtistState;
}

type ArtistEntry = StoredPreview<ArtistDraft, ArtistJob>;
type ActiveJob = ArtistJob & { state: Extract<ArtistState, { status: "running" }> };
const unconfirmed = "The service did not confirm the follow. Check the destination profile before trying again.";

let store: PreviewStore<ArtistDraft, ArtistJob> | undefined;

export function artistPreviewStore(): PreviewStore<ArtistDraft, ArtistJob> {
  return store ??= new PreviewStore(resolve(process.env.MUSIC_TRANSFER_DB_PATH || ".data/music-transfer.sqlite"), "artist_previews");
}

export async function openArtistPreview(id: string) {
  const browserId = await browserSessionId();
  const store = artistPreviewStore();
  const direction = store.readDirection(id, browserId);
  const session = await requireSession(direction);
  const owner = { browserId, account: session.account };
  return { store, session, owner, preview: store.read(id, owner) };
}

function uniqueArtists(artists: Artist[]): Artist[] {
  return [...new Map(artists.map((artist) => [artist.id, artist])).values()];
}

export function markFollowing(candidates: Artist[], following: ReadonlySet<string>): Artist[] {
  return uniqueArtists(candidates).map((artist) => following.has(artist.id) ? { ...artist, alreadyFollowing: true } : artist);
}

export async function generateArtistDraft(
  direction: TransferDirection,
  catalog: ReturnType<typeof artistCatalog>,
): Promise<Omit<ArtistDraft, "previewId">> {
  const [artists, following] = await Promise.all([catalog.sourceArtists(), catalog.following()]);
  const { source, target } = directions[direction];
  const known = new Set(following.map(({ id }) => id));
  const rows: ArtistPreviewRow[] = [];
  const sources = uniqueArtists(artists);
  for (let start = 0; start < sources.length; start += 3) {
    const batch = sources.slice(start, start + 3);
    const matches = await Promise.all(batch.map(async (artist, index): Promise<ArtistPreviewRow> => {
      const term = source === "youtube" ? artist.name.replace(/\s+-\s+Topic$/i, "").trim() : artist.name;
      const name = normalizeText(term);
      const position = start + index;
      const candidates = name && term ? markFollowing(await catalog.search(term.slice(0, 200)), known) : [];
      const exact = candidates.filter((candidate) => normalizeText(candidate.name) === name);
      const suggestedFirst = [...exact, ...candidates.filter((candidate) => normalizeText(candidate.name) !== name)];
      // Profile and channel names require the listener to confirm the identity.
      const selectedId = source === "spotify" && target === "apple" && exact.length === 1 ? exact[0].id : null;
      const status = selectedId ? "match" : candidates.length > 0 ? "review" : "missing";
      return { position, artist, candidates: suggestedFirst, status, selectedId };
    }));
    rows.push(...matches);
  }
  return { direction, rows, followingIds: [...known] };
}

function artistSelections(preview: ArtistDraft, selections: unknown): (string | null)[] {
  const invalid = () => new AppError("The artist selections do not match the preview.", 400);
  if (!Array.isArray(selections) || selections.length !== preview.rows.length) throw invalid();

  const byPosition = new Map<number, string | null>();
  for (const selection of selections) {
    if (!selection || typeof selection !== "object"
      || !Number.isInteger(selection.position) || byPosition.has(selection.position)
      || (selection.artistId !== null && typeof selection.artistId !== "string")) throw invalid();
    byPosition.set(selection.position, selection.artistId);
  }
  return preview.rows.map(({ position, candidates }) => {
    const id = byPosition.get(position);
    if (id === undefined || (id !== null && !candidates.some((candidate) => candidate.id === id))) throw invalid();
    return id;
  });
}

export function confirmArtistTransfer(preview: ArtistDraft, selections: unknown, existing?: ArtistJob): ArtistJob {
  const selectedIds = artistSelections(preview, selections);
  if (existing) {
    if (JSON.stringify(selectedIds) !== JSON.stringify(existing.selections)) {
      throw new AppError("The transfer has already started with different artist selections.", 409);
    }
    return existing;
  }
  if (!selectedIds.some((id) => id !== null)) throw new AppError("Select at least one artist to transfer.");

  const seen = new Set<string>();
  const alreadyFollowing = new Set(preview.followingIds);
  const rows = preview.rows.map(({ position, artist, candidates }, index): ArtistResultRow => {
    const target = candidates.find(({ id }) => id === selectedIds[index]);
    const base = { position, name: artist.name, target };
    if (!target) return { ...base, outcome: "skipped" };
    if (alreadyFollowing.has(target.id)) return { ...base, outcome: "already-followed" };
    if (seen.has(target.id)) return { ...base, outcome: "skipped", message: "The profile has already been selected for another row." };
    seen.add(target.id);
    return { ...base, outcome: "pending" };
  });
  return { selections: selectedIds, rows, state: { status: rows.some(({ outcome }) => outcome === "pending") ? "pending" : "completed" } };
}

export function claimArtistWrite(job: ArtistJob, now = Date.now()): ActiveJob | undefined {
  const { state } = job;
  if (state.status !== "pending" && state.status !== "paused") return;
  if (state.status === "paused" && state.retryAt && state.retryAt > now) return;
  const row = job.rows.find(({ outcome }) => outcome === "pending");
  if (row) return { ...job, state: { status: "running", position: row.position, expiresAt: now + 90_000 } };
}

function finishRow(
  job: ActiveJob, outcome: "followed" | "requested" | "failed" | "unconfirmed", message?: string,
): ArtistJob {
  const rows = job.rows.map((row) => row.position === job.state.position ? { ...row, outcome, message } : row);
  if (outcome === "unconfirmed") return { ...job, rows, state: { status: "interrupted", message: unconfirmed } };
  return { ...job, rows, state: { status: rows.some((row) => row.outcome === "pending") ? "pending" : "completed" } };
}

export async function performArtistWrite(
  job: ActiveJob,
  target: ReturnType<typeof artistCatalog>,
  direction: TransferDirection,
): Promise<ArtistJob> {
  const row = job.rows.find(({ position }) => position === job.state.position);
  if (!row?.target) throw new AppError("The artist selection could not be read.", 500);

  try {
    await target.follow(row.target.id);
    return finishRow(job, directions[direction].target === "apple" ? "requested" : "followed");
  } catch (error) {
    if (error instanceof WriteRejected) {
      if (error.status === 401 || error.status === 403 || error.status === 429 || error.retryAt !== undefined) {
        return { ...job, state: { status: "paused", message: error.message, retryAt: error.retryAt } };
      }
      return finishRow(job, "failed", error.message);
    }
    return finishRow(job, "unconfirmed", unconfirmed);
  }
}

export function artistProgress(entry: ArtistEntry, now = Date.now()): ArtistProgress {
  const { data, transfer } = entry;
  if (!transfer) throw new AppError("The artist transfer has not started.", 404);
  const job = transfer.state.status === "running" && transfer.state.expiresAt <= now
    ? finishRow({ ...transfer, state: transfer.state }, "unconfirmed", unconfirmed)
    : transfer;
  return {
    previewId: data.previewId,
    direction: data.direction,
    state: job.state.status,
    rows: job.rows,
    message: "message" in job.state ? job.state.message : undefined,
    retryAt: job.state.status === "paused" ? job.state.retryAt : undefined,
  };
}
