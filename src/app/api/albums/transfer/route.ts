import { albumReview, confirmAlbum, openAlbumReview, searchAlbumReview } from "@/lib/albums";
import { assertSameOrigin } from "@/lib/config";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("previewId");
    if (!id) throw new AppError("Choose an album transfer.");
    return jsonResponse(albumReview((await openAlbumReview(id)).entry));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { previewId, albumId, query } = await readJson(request);
    if (typeof previewId !== "string" || !previewId) throw new AppError("Choose an album transfer.");
    if (typeof query === "string" && typeof albumId === "undefined") {
      const term = query.trim();
      if (!term || term.length > 200) throw new AppError("Enter a search term of up to 200 characters.");
      return jsonResponse(await searchAlbumReview(previewId, term));
    }
    if (typeof albumId !== "string" || !albumId || query !== undefined) throw new AppError("Choose an album edition.");
    return jsonResponse(await confirmAlbum(previewId, albumId));
  } catch (error) {
    return errorResponse(error);
  }
}
