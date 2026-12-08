import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { beforeEach, test } from "node:test";
import {
  addApplePlaylistTracks,
  createApplePlaylist,
  verifyAppleMusicUserToken,
} from "../src/lib/apple";

const fakeToken = "music-user-token-for-test";
const api = "https://api.music.apple.com/v1";
const { privateKey } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

beforeEach(() => {
  process.env.APPLE_MUSIC_TEAM_ID = "TESTTEAMID";
  process.env.APPLE_MUSIC_KEY_ID = "TESTKEYID1";
  process.env.APPLE_MUSIC_PRIVATE_KEY = privateKey;
});

test("passes both authorization headers and reports denied Apple Music access", async (context) => {
  const fetch = context.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));

  await assert.rejects(() => verifyAppleMusicUserToken(fakeToken), {
    status: 403,
    message: /Apple Music nekade åtkomst/,
  });

  const [request] = fetch.mock.calls;
  assert.ok(request);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = request.arguments;
  assert.equal(url, `${api}/me/storefront`);
  assert.ok(options);
  assert.equal(options.method, "GET");
  const headers = new Headers(options.headers);
  assert.match(headers.get("Authorization") ?? "", /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(headers.get("Music-User-Token"), fakeToken);
});

test("creates an Apple library playlist and appends ordered song references", async (context) => {
  const playlist = { id: "p.new-library-playlist", url: "https://music.apple.com/se/playlist/test/pl.example" };
  const requests: { url: string; method: string | undefined; body: unknown }[] = [];
  context.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    requests.push({
      url,
      method: options.method,
      body: JSON.parse(String(options.body)),
    });
    if (url === `${api}/me/library/playlists`) {
      return Response.json({ data: [{ id: playlist.id, attributes: { url: playlist.url } }] }, { status: 201 });
    }
    return new Response(null, { status: 204 });
  });

  assert.deepEqual(await createApplePlaylist(fakeToken, "Spellista från test"), playlist);
  await addApplePlaylistTracks(fakeToken, playlist.id, ["200", "100", "200"]);

  assert.deepEqual(requests, [
    {
      url: `${api}/me/library/playlists`,
      method: "POST",
      body: { attributes: { name: "Spellista från test" } },
    },
    {
      url: `${api}/me/library/playlists/${playlist.id}/tracks`,
      method: "POST",
      body: { data: [{ id: "200", type: "songs" }, { id: "100", type: "songs" }, { id: "200", type: "songs" }] },
    },
  ]);
});
