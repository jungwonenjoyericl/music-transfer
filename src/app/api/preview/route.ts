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
    if (!id) throw new AppError("Välj en förhandsgranskning.");
    const { preview } = await openStoredPreview(id);
    if (preview.transfer) throw new AppError("Kopieringen har startat. Du kan öppna den i historiken.", 409);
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
    if (!direction) throw new AppError("Välj en överföringsriktning.");
    const fromCsv = csv !== undefined;
    if (fromCsv ? typeof csv !== "string" || playlistId !== undefined : typeof playlistId !== "string" || !playlistId) {
      throw new AppError("Välj en spellista eller CSV-fil.");
    }
    if (destinationId !== undefined && (typeof destinationId !== "string" || !destinationId || destinationId.length > 256)) {
      throw new AppError("Välj en giltig målspellista.");
    }
    if (mode !== undefined && (playlistId !== savedSongsSourceId || (mode !== "library" && mode !== "playlist"))) {
      throw new AppError("Välj hur de sparade låtarna ska kopieras.");
    }
    if (mode === "library" && destinationId) throw new AppError("Välj bibliotek eller målspellista.");

    const session = await requireSession(direction, fromCsv);
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("Det gick inte att skapa en förhandsgranskning.", 500);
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
      source = { playlist: { id: "csv-import", name: label || "Importerade låtar", trackCount: tracks.length }, tracks };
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
