import { assertSameOrigin, isDemoMode } from "@/lib/config";
import { parseDirection } from "@/lib/direction";
import { AppError, errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { cleanUnusedSyncGrants } from "@/lib/sync-credentials";
import { syncStore, syncView } from "@/lib/sync-store";
import { syncIntervals, type SyncInterval } from "@/lib/sync-types";
import { clearSyncQueue, createSync, openSyncReview, renewSync, runSync, scheduleSession, syncAvailable, syncChoices, visibleSyncs } from "@/lib/sync-workflow";
import { browserSessionId } from "@/lib/workflow-session";

export async function GET(request: Request) {
  try {
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("Schedules could not be opened for this browser.", 500);
    const value = new URL(request.url).searchParams.get("direction");
    if (value) {
      const direction = parseDirection(value);
      if (!direction) throw new AppError("Choose two music services.");
      return jsonResponse(await syncChoices(direction, browserId));
    }
    const demo = isDemoMode();
    const schedules = await visibleSyncs(browserId);
    return jsonResponse({ demo, available: syncAvailable(), schedules });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    const browserId = await browserSessionId(true);
    if (!browserId) throw new AppError("Schedules could not be opened for this browser.", 500);
    if (body.action === "create") {
      if (!isDemoMode() && body.authorized !== true) {
        throw new AppError("Consent to storing encrypted account connections for this schedule.");
      }
      const { sourceId, destinationId, intervalHours } = body;
      const direction = parseDirection(body.direction);
      if (!direction || typeof sourceId !== "string" || !sourceId || sourceId.length > 300 ||
          typeof destinationId !== "string" || !destinationId || destinationId.length > 300 ||
          !syncIntervals.some((hours) => hours === intervalHours)) {
        throw new AppError("Choose a source, destination, and interval for the sync.");
      }
      return jsonResponse(syncView(await createSync(browserId, direction, sourceId, destinationId, intervalHours as SyncInterval)), 201);
    }
    if (typeof body.id !== "string") throw new AppError("Choose a schedule.");
    const store = syncStore();
    const schedule = store.read(body.id, browserId);
    if (schedule.definition.demo !== isDemoMode()) throw new AppError("The schedule is unavailable in the current mode.", 404);
    switch (body.action) {
      case "run": await runSync(schedule, false); break;
      case "pause":
        await scheduleSession(schedule);
        store.setEnabled(schedule, false);
        break;
      case "enable":
        await scheduleSession(schedule);
        if (schedule.state.reconnect) throw new AppError("Renew the connections before enabling this sync.", 409);
        store.setEnabled(schedule, true);
        break;
      case "reconnect": await renewSync(schedule); break;
      case "review": return jsonResponse({ previewId: await openSyncReview(schedule) });
      case "clearQueue": await clearSyncQueue(schedule); break;
      case "delete":
        store.remove(schedule);
        cleanUnusedSyncGrants();
        return jsonResponse({ deleted: true });
      default: throw new AppError("Choose an action for this schedule.");
    }
    return jsonResponse(syncView(store.read(schedule.id, browserId)));
  } catch (error) {
    return errorResponse(error);
  }
}
