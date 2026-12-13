import { supportsAlbumLibrary, type Album, type AlbumPreview, type AlbumReview, type AlbumSaveResult } from "./album-types";
import { getAppleLibraryAlbum, getAppleLibraryAlbums, readAppleAlbumTracks, saveAppleLibraryAlbum, searchAppleAlbums } from "./apple";
import { catalogLookup } from "./catalog";
import { demoLibraryAlbums, readDemoAlbumTracks } from "./demo";
import { directions, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { normalizeText } from "./matching";
import { generatePreviewRows } from "./preview";
import { PreviewStore, previewStore, workflowDatabasePath, type StoredPreview } from "./preview-store";
import { getSpotifySavedAlbum, getSpotifySavedAlbums, readSpotifyAlbumTracks, saveSpotifyAlbum, searchSpotifyAlbums } from "./spotify";
import { WriteRejected } from "./transfer";
import { assertDirectionAccess, browserSessionId, requireSession, type WorkflowSession } from "./workflow-session";

interface AlbumJob extends AlbumSaveResult {
  expiresAt?: number;
}

let store: PreviewStore<AlbumPreview, AlbumJob> | undefined;
function albumStore() {
  return store ??= new PreviewStore(workflowDatabasePath(), "album_previews");
}

export function assertAlbumDirection(direction: TransferDirection): void {
  if (!supportsAlbumLibrary(directions[direction].source)) throw new AppError("Choose Spotify or Apple Music as the album source.");
}

function appleAccount(session: Extract<WorkflowSession, { demo: false }>) {
  const apple = session.connections.apple;
  if (!apple) throw new AppError("Connect Apple Music to continue.", 401);
  return apple;
}

export async function listSavedAlbums(direction: TransferDirection, session: WorkflowSession) {
  const { source } = directions[direction];
  if (session.demo) return demoLibraryAlbums(source);
  return source === "spotify" ? getSpotifySavedAlbums() : getAppleLibraryAlbums(appleAccount(session).token);
}

async function readSavedAlbum(direction: TransferDirection, session: WorkflowSession, id: string): Promise<Album> {
  const { source } = directions[direction];
  if (!session.demo) {
    return source === "spotify" ? getSpotifySavedAlbum(id) : getAppleLibraryAlbum(id, appleAccount(session).token);
  }
  const album = demoLibraryAlbums(source).find((item) => item.id === id);
  if (!album) throw new AppError("The album is unavailable in your demo library.", 404);
  return album;
}

function nativeAccess(direction: TransferDirection, session: WorkflowSession) {
  const { target } = directions[direction];
  if (!supportsAlbumLibrary(target)) throw new AppError("Choose Spotify or Apple Music to save an entire album.");
  if (!session.demo && target === "spotify" && !session.connections.spotify?.canSaveSongs) {
    throw new AppError("Reconnect Spotify and allow the app to save albums to your library.", 403);
  }
}

async function findEditions(direction: TransferDirection, session: WorkflowSession, album: Album, query?: string) {
  const { target } = directions[direction];
  const term = query ?? `${album.title} ${album.artist}`;
  let candidates: Album[];
  if (session.demo) {
    const terms = normalizeText(term).split(" ").filter(Boolean);
    candidates = demoLibraryAlbums(target, true).filter((item) => {
      const description = normalizeText(`${item.title} ${item.artist}`);
      return terms.every((token) => description.includes(token));
    });
  } else {
    candidates = target === "spotify" ? await searchSpotifyAlbums(term) : await searchAppleAlbums(appleAccount(session).storefront, term);
  }

  function score(candidate: Album) {
    return 8 * Number(normalizeText(candidate.artist) === normalizeText(album.artist))
      + 4 * Number(normalizeText(candidate.title) === normalizeText(album.title))
      + Number(Boolean(album.trackCount && candidate.trackCount === album.trackCount))
      + Number(Boolean(album.releaseDate && candidate.releaseDate?.slice(0, 4) === album.releaseDate.slice(0, 4)));
  }
  return [...new Map(candidates.map((candidate) => [candidate.id, candidate])).values()].sort((a, b) => score(b) - score(a));
}

export async function prepareAlbum(direction: TransferDirection, session: WorkflowSession, id: string, browserId: string) {
  assertAlbumDirection(direction);
  const { source, target } = directions[direction];
  if (supportsAlbumLibrary(target)) {
    nativeAccess(direction, session);
    const album = await readSavedAlbum(direction, session, id);
    const candidates = await findEditions(direction, session, album);
    const preview = albumStore().create({ direction, album, candidates }, browserId, session.account);
    return { kind: "album" as const, preview };
  }

  assertDirectionAccess(session, direction);
  const album = await readSavedAlbum(direction, session, id);
  const tracks = session.demo ? readDemoAlbumTracks(album, source)
    : source === "spotify" ? await readSpotifyAlbumTracks(album)
      : await readAppleAlbumTracks(album.id, appleAccount(session).token, appleAccount(session).storefront);
  const rows = await generatePreviewRows(tracks, await catalogLookup(direction, session));
  const playlist = { id: `album:${album.id}`, name: album.title, owner: album.artist, trackCount: tracks.length, artworkUrl: album.artworkUrl };
  const { previewId } = previewStore().create({ direction, playlist, rows }, browserId, session.account);
  return { kind: "playlist" as const, previewId };
}

export async function openAlbumReview(id: string) {
  const database = albumStore();
  const browserId = await browserSessionId();
  const direction = database.readDirection(id, browserId);
  const session = await requireSession(direction);
  const owner = { browserId, account: session.account };
  return { database, owner, session, direction, entry: database.read(id, owner) };
}

const unconfirmed = "The save could not be confirmed. Check for the album in your destination library.";

export function albumReview({ data, transfer }: StoredPreview<AlbumPreview, AlbumJob>): AlbumReview {
  if (!transfer) return { kind: "album", preview: data };
  const { expiresAt = 0, ...result } = transfer;
  return {
    kind: "album", preview: data,
    result: transfer.state === "saving" && expiresAt <= Date.now()
      ? { albumId: result.albumId, state: "unconfirmed", message: unconfirmed }
      : result,
  };
}

export async function searchAlbumReview(id: string, term: string) {
  const { database, owner, entry, direction, session } = await openAlbumReview(id);
  if (entry.transfer) throw new AppError("The album selection is locked because the transfer has started.", 409);
  nativeAccess(direction, session);
  const candidates = await findEditions(direction, session, entry.data.album, term);
  const data = { ...entry.data, candidates };
  const updated = database.save(entry, { data });
  if (!updated) return albumReview(database.read(id, owner));
  return albumReview(updated);
}

async function writeAlbum(direction: TransferDirection, session: WorkflowSession, id: string): Promise<void> {
  if (session.demo) return;
  if (directions[direction].target === "spotify") return saveSpotifyAlbum(id);
  const { token, storefront } = appleAccount(session);
  return saveAppleLibraryAlbum(token, storefront, id);
}

export async function confirmAlbum(id: string, albumId: string) {
  const { database, owner, entry, direction, session } = await openAlbumReview(id);
  nativeAccess(direction, session);
  if (!entry.data.candidates.some((album) => album.id === albumId)) {
    throw new AppError("Choose an album edition from this preview.");
  }
  const current = entry.transfer;
  if (current) {
    if (current.albumId !== albumId) throw new AppError("A different album edition has already been confirmed.", 409);
    if (current.state !== "paused" || (current.retryAt ?? 0) > Date.now()) return albumReview(entry);
  }
  const claimed = database.save(entry, { transfer: { albumId, state: "saving", expiresAt: Date.now() + 90_000 } });
  if (!claimed) return albumReview(database.read(id, owner));
  let result: AlbumJob;
  try {
    await writeAlbum(direction, session, albumId);
    result = { albumId, state: "saved" };
  } catch (issue) {
    if (issue instanceof WriteRejected) {
      const paused = issue.status === 401 || issue.status === 403 || Boolean(issue.retryAt);
      result = { albumId, state: paused ? "paused" : "failed", message: issue.message, retryAt: issue.retryAt };
    } else {
      result = { albumId, state: "unconfirmed", message: issue instanceof AppError ? issue.message : unconfirmed };
    }
  }
  return albumReview(database.save(claimed, { transfer: result }) ?? database.read(id, owner));
}
