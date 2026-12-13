import { savedSongsSourceId } from "./saved-song-options";
import { assertSavedSongsAccess } from "./saved-songs";
import { assertDirectionAccess, type WorkflowSession } from "./workflow-session";
import type { PreviewResponse } from "./workflow-types";

export function assertPreviewAccess(
  session: WorkflowSession,
  { direction, playlist, savedSongsDestination }: Pick<PreviewResponse, "direction" | "savedSongsDestination"> & { playlist: { id: string } },
) {
  if (playlist.id === savedSongsSourceId) {
    assertSavedSongsAccess(direction, session, savedSongsDestination ?? "playlist");
  } else {
    assertDirectionAccess(session, direction);
  }
}
