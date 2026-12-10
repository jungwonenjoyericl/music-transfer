import { isDemoMode } from "./config";
import { cleanUnusedSyncGrants } from "./sync-credentials";
import { syncStore } from "./sync-store";
import { runSync, syncAvailable } from "./sync-workflow";

const checkEveryMs = 30_000;

export function startSyncRunner(): void {
  const runtime = globalThis as typeof globalThis & { musicTransferSyncTimer?: ReturnType<typeof setInterval> };
  if (runtime.musicTransferSyncTimer || !syncAvailable()) return;
  let checking = false;
  const check = async () => {
    if (checking) return;
    checking = true;
    try {
      syncStore().cleanExpiredOwners();
      cleanUnusedSyncGrants();
      for (const schedule of syncStore().due(isDemoMode())) {
        try {
          await runSync(schedule, true);
        } catch {
          console.error("MusicTransfer could not update a scheduled playlist sync.");
        }
      }
    } catch {
      console.error("MusicTransfer could not open the playlist sync queue.");
    } finally {
      checking = false;
    }
  };
  runtime.musicTransferSyncTimer = setInterval(() => void check(), checkEveryMs);
  runtime.musicTransferSyncTimer.unref();
  void check();
}
