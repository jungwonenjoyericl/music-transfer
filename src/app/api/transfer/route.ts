import { addApplePlaylistTracks, createApplePlaylist } from "@/lib/apple";
import { assertSameOrigin } from "@/lib/config";
import { demoTransferTarget } from "@/lib/demo";
import { defaultDirection, directions } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { readPreview, setTransferState } from "@/lib/preview-store";
import { spotifyTransferTarget } from "@/lib/spotify";
import { copyPlaylist, prepareTransfer } from "@/lib/transfer";
import { assertDirectionAccess, browserSessionId, requireSession } from "@/lib/workflow-session";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const { previewId, selections } = await readJson(request);
    if (typeof previewId !== "string") throw new AppError("Förhandsgranska spellistan före kopiering.");

    const preview = readPreview(previewId, await browserSessionId(), session.account);
    const direction = preview.direction ?? defaultDirection;
    assertDirectionAccess(session, direction);
    const items = prepareTransfer(preview.rows, selections);
    const selectionKey = JSON.stringify(items);
    if (preview.transfer.status !== "ready" && preview.transfer.selectionKey !== selectionKey) {
      throw new AppError("En kopiering har redan startats med andra låtval. Kontrollera resultatet innan du förhandsgranskar igen.", 409);
    }
    if (preview.transfer.status === "completed") return jsonResponse(preview.transfer.result);
    if (preview.transfer.status === "failed") throw preview.transfer.error;
    if (preview.transfer.status === "running") throw new AppError("Kopieringen pågår redan.", 409);
    if (items.every(({ trackId }) => trackId === null)) throw new AppError("Välj minst en låt att kopiera.");

    setTransferState(preview, { status: "running", selectionKey });
    try {
      const target = session.demo
        ? demoTransferTarget(preview.playlist.id, direction)
        : direction === "apple-to-spotify"
          ? await spotifyTransferTarget()
          : {
            create: (name: string) => createApplePlaylist(session.apple.token, name),
            append: (id: string, trackId: string) => addApplePlaylistTracks(session.apple.token, id, [trackId]),
          };
      const result = await copyPlaylist(preview.playlist.name, items, target);
      setTransferState(preview, { status: "completed", selectionKey, result });
      return jsonResponse(result);
    } catch (error) {
      // An upstream failure may happen after creation. The same confirmation must not create another playlist.
      const failure = error instanceof AppError ? error : new AppError(
        `Kopieringen kunde inte bekräftas. Kontrollera ${directions[direction].targetName} innan du försöker igen.`,
        502,
      );
      setTransferState(preview, { status: "failed", selectionKey, error: failure });
      throw failure;
    }
  } catch (error) {
    return errorResponse(error);
  }
}
