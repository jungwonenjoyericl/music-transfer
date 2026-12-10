import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  inSyncBackground, readSyncCookie, storeSyncGrants, withSyncGrants, withSyncRotation, writeSyncCookie,
} from "../src/lib/sync-credentials";
import { syncStore } from "../src/lib/sync-store";

const spotifyCookie = "musictransfer-spotify-session";
const soundCloudCookie = "musictransfer-soundcloud-session";

test("isolates encrypted scheduled grants and shares a coordinated refresh between worker invocations", async (context) => {
  const directory = mkdtempSync(join(tmpdir(), "musictransfer-sync-grants-"));
  const priorPath = process.env.MUSIC_TRANSFER_DB_PATH;
  const priorKey = process.env.MUSIC_TRANSFER_SYNC_KEY;
  process.env.MUSIC_TRANSFER_DB_PATH = join(directory, "sync.sqlite");
  process.env.MUSIC_TRANSFER_SYNC_KEY = "ab".repeat(32);
  context.after(() => {
    syncStore().database.close();
    if (priorPath === undefined) delete process.env.MUSIC_TRANSFER_DB_PATH;
    else process.env.MUSIC_TRANSFER_DB_PATH = priorPath;
    if (priorKey === undefined) delete process.env.MUSIC_TRANSFER_SYNC_KEY;
    else process.env.MUSIC_TRANSFER_SYNC_KEY = priorKey;
    rmSync(directory, { force: true, recursive: true });
  });

  const fixture = {
    [spotifyCookie]: "fictional-spotify-credential",
    [soundCloudCookie]: "fictional-soundcloud-credential",
    "musictransfer-youtube-session": "other-provider-credential",
  };
  const readCookie = (name: string) => fixture[name as keyof typeof fixture];
  const ids = storeSyncGrants("spotify-to-soundcloud", readCookie);
  assert.equal(ids.length, 2);
  assert.deepEqual(storeSyncGrants("spotify-to-soundcloud", readCookie), ids);
  const encrypted = syncStore().database.prepare("SELECT sealed FROM sync_grants").all();
  assert.equal(encrypted.length, 2);
  assert.ok(encrypted.every(({ sealed }) => typeof sealed === "string" && !sealed.includes("fictional")));
  assert.equal(inSyncBackground(), false);

  const updated = "rotated-soundcloud-credential";
  let notifyLocked!: () => void;
  let finishWrite!: () => void;
  const locked = new Promise<void>((resolve) => { notifyLocked = resolve; });
  const unlock = new Promise<void>((resolve) => { finishWrite = resolve; });
  const first = withSyncGrants(ids, async () => {
    assert.equal(inSyncBackground(), true);
    assert.equal(await readSyncCookie(spotifyCookie), fixture[spotifyCookie]);
    assert.equal(await readSyncCookie("musictransfer-youtube-session"), undefined);
    await withSyncRotation(soundCloudCookie, async () => {
      assert.equal(await readSyncCookie(soundCloudCookie), fixture[soundCloudCookie]);
      notifyLocked();
      await unlock;
      assert.equal(writeSyncCookie(soundCloudCookie, updated), true);
    });
  });
  await locked;
  const second = withSyncGrants(ids, () => withSyncRotation(soundCloudCookie, () => readSyncCookie(soundCloudCookie)));
  finishWrite();
  await first;
  assert.equal(await second, updated);
  assert.deepEqual(storeSyncGrants("spotify-to-soundcloud", readCookie), ids);
  assert.equal(inSyncBackground(), false);

  process.env.MUSIC_TRANSFER_SYNC_KEY = "cd".repeat(32);
  assert.throws(() => withSyncGrants(ids, async () => undefined), /Förnya anslutningarna/);
});
