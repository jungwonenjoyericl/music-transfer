import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PreviewStore } from "../src/lib/preview-store";
import { nextTransferWrite, startTransfer } from "../src/lib/transfer";

test("only one process can reserve a write and another process can read its checkpoint", () => {
  const directory = mkdtempSync(join(tmpdir(), "musictransfer-store-"));
  const database = join(directory, "transfer.sqlite");
  const first = new PreviewStore(database);
  const second = new PreviewStore(database);

  try {
    const owner = { browserId: "owner", account: "account" };
    const { previewId } = first.create({
      direction: "spotify-to-apple",
      playlist: { id: "playlist", name: "Playlist" },
      rows: [],
    }, owner.browserId, owner.account);
    const job = startTransfer([{ position: 0, trackId: "track" }]);
    const draft = first.read(previewId, owner);
    assert.ok(first.save(draft, { transfer: job }));

    const firstRead = first.read(previewId, owner);
    const secondRead = second.read(previewId, owner);
    const write = nextTransferWrite(job);
    assert.ok(write);
    assert.ok(first.save(firstRead, { transfer: write }));
    assert.equal(second.save(secondRead, { transfer: write }), undefined);
    assert.deepEqual(second.read(previewId, owner).transfer, write);
    assert.throws(() => second.read(previewId, { ...owner, browserId: "other" }), { status: 409 });
    assert.throws(() => second.read(previewId, { ...owner, account: "other" }), { status: 409 });
  } finally {
    first.close();
    second.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
