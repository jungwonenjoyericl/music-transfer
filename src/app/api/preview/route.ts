import { catalogLookup, providerAdapter } from "@/lib/catalog";
import { assertSameOrigin } from "@/lib/config";
import { readDemoPlaylist } from "@/lib/demo";
import { annotateExistingRows, getDestination } from "@/lib/destination";
import { defaultDirection, directions, parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { listeningSource } from "@/lib/listening-options";
import { readListeningSource } from "@/lib/listening";
import { generatePreviewRows } from "@/lib/preview";
import { assertPreviewAccess } from "@/lib/preview-access";
import { previewStore } from "@/lib/preview-store";
import { savedSongsPlaylistName, savedSongsSourceId } from "@/lib/saved-song-options";
import { readSavedSongs } from "@/lib/saved-songs";
import { parseTrackCsv, TrackCsvError } from "@/lib/track-csv";
import { browserSessionId, openStoredPreview, requireSession } from "@/lib/workflow-session";
import type { PreviewResponse, SourcePlaylist, SourceTrack } from "@/lib/workflow-types";

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("previewId");
    if (!id) throw new AppError("Choose a preview.");
    const { preview } = await openStoredPreview(id);
    if (preview.transfer) throw new AppError("The transfer has started. You can reopen it from history.", 409);
    return jsonResponse(preview.data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { playlistId, csv, name, destinationId, savedSongsDestination: mode, direction: value = defaultDirection } = await readJson(request);
    const direction = parseDirection(value);
    if (!direction) throw new AppError("Choose a transfer direction.");
    const fromCsv = csv !== undefined;
    if (fromCsv ? typeof csv !== "string" || playlistId !== undefined : typeof playlistId !== "string" || !playlistId) {
      throw new AppError("Choose a playlist or CSV file.");
    }
    if (destinationId !== undefined && (typeof destinationId !== "string" || !destinationId || destinationId.length > 256)) {
      throw new AppError("Choose a valid destination playlist.");
    }
    if (mode !== undefined && (playlistId !== savedSongsSourceId || (mode !== "library" && mode !== "playlist"))) {
      throw new AppError("Choose how to copy your saved tracks.");
    }
    if (mode === "library" && destinationId) throw new AppError("Choose either the library or a destination playlist.");

    const session = await requireSession(direction, fromCsv);
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("The preview could not be created.", 500);
    const options = {
      direction,
      ...(mode === "library" && { savedSongsDestination: "library" as const }),
    };
    assertPreviewAccess(session, { ...options, playlist: { id: typeof playlistId === "string" ? playlistId : "csv-import" } });
    const listening = listeningSource(playlistId);

    let source: { playlist: SourcePlaylist; tracks: SourceTrack[] };
    if (typeof csv === "string") {
      const tracks = parseTrackCsv(csv);
      const label = typeof name === "string" ? name.trim().replace(/\.csv$/i, "").trim().slice(0, 100) : "";
      source = { playlist: { id: "csv-import", name: label || "Imported tracks", trackCount: tracks.length }, tracks };
    } else if (playlistId === savedSongsSourceId) {
      source = await readSavedSongs(direction, session);
      if (mode !== "library") source.playlist.name = savedSongsPlaylistName;
    } else if (listening) {
      source = await readListeningSource(listening.id, direction, session);
    } else {
      const id = String(playlistId);
      source = session.demo ? readDemoPlaylist(id, direction) : await providerAdapter(directions[direction].source, session).read(id);
    }
    const current = typeof destinationId === "string" ? await getDestination(direction, session, destinationId, browserId) : undefined;
    const target = await catalogLookup(direction, session);
    const matches = await generatePreviewRows(source.tracks, target);
    const draft: Omit<PreviewResponse, "previewId"> = {
      ...options,
      playlist: source.playlist,
      rows: current ? annotateExistingRows(matches, current.tracks) : matches,
      ...(current && { destination: current.destination }),
      ...(fromCsv && { targetOnly: true }),
    };
    return jsonResponse(previewStore().create(draft, browserId, session.account));
  } catch (error) {
    return errorResponse(error instanceof TrackCsvError ? new AppError(error.message) : error);
  }
}
