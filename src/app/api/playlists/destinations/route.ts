import { getDestinationChoices } from "@/lib/destination";
import { parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { assertDirectionAccess, browserSessionId, requireSession } from "@/lib/workflow-session";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const direction = parseDirection(params.get("direction"));
    if (!direction) throw new AppError("Välj en överföringsriktning.");
    const session = await requireSession(direction, params.get("targetOnly") === "true");
    assertDirectionAccess(session, direction);
    return jsonResponse({ playlists: await getDestinationChoices(direction, session, await browserSessionId()) });
  } catch (error) {
    return errorResponse(error);
  }
}
