export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startSyncRunner } = await import("./lib/sync-runner");
    startSyncRunner();
  }
}
