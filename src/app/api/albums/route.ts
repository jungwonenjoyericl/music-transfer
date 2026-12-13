import { assertAlbumDirection, listSavedAlbums, prepareAlbum } from "@/lib/albums";
import { assertSameOrigin } from "@/lib/config";
import { parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { browserSessionId, requireSession } from "@/lib/workflow-session";

function albumDirection(value: unknown) {
  const direction = parseDirection(value);
  if (!direction) throw new AppError("Choose a transfer direction.");
  assertAlbumDirection(direction);
  return direction;
}

export async function GET(request: Request) {
  try {
    const direction = albumDirection(new URL(request.url).searchParams.get("direction"));
    return jsonResponse({ albums: await listSavedAlbums(direction, await requireSession(direction)) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { direction: value, albumId } = await readJson(request);
    const direction = albumDirection(value);
    if (typeof albumId !== "string" || !albumId || albumId.length > 256) throw new AppError("Choose a saved album.");
    const session = await requireSession(direction);
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("The preview could not be created.", 500);
    return jsonResponse(await prepareAlbum(direction, session, albumId, browserId));
  } catch (error) {
    return errorResponse(error);
  }
}
