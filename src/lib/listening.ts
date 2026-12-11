import { getAppleRecentlyPlayedTracks } from "./apple";
import { readDemoListeningTracks } from "./demo";
import { directions, type TransferDirection } from "./direction";
import { AppError } from "./errors";
import { listeningSources, type ListeningSourceId } from "./listening-options";
import { readSpotifyListeningTracks } from "./spotify";
import type { WorkflowSession } from "./workflow-session";

export async function readListeningSource(id: ListeningSourceId, direction: TransferDirection, session: WorkflowSession) {
  const { source } = directions[direction];
  const selection = listeningSources[id];
  const { name, intent } = selection;
  if (source !== "spotify" && (source !== "apple" || intent !== "recently-played")) {
    throw new AppError("Den valda källan erbjuder inte den här lyssningslistan.", 400);
  }
  const tracks = session.demo ? readDemoListeningTracks(id, source)
    : source === "spotify" ? await readSpotifyListeningTracks(selection.intent === "top-tracks" ? selection.range : undefined)
      : await appleRecent(session.connections.apple);
  return { playlist: { id, name, trackCount: tracks.length }, tracks };
}

function appleRecent(connection: { token: string; storefront: string } | null) {
  if (!connection) throw new AppError("Anslut Apple Music för att läsa nyligen spelade låtar.", 401);
  return getAppleRecentlyPlayedTracks(connection.token, connection.storefront);
}
