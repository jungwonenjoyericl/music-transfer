import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { beforeEach, test } from "node:test";
import {
  addApplePlaylistTracks,
  createApplePlaylist,
  getApplePlaylists,
  readApplePlaylist,
  searchAppleTracks,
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

test("returns only an Apple Music clip and song link from the catalog response", async (context) => {
  const clip = "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/test.m4a";
  const link = "https://music.apple.com/se/song/test/123";
  const attributes = { name: "Test", artistName: "Signe", url: link };
  context.mock.method(globalThis, "fetch", async () => Response.json({
    results: { songs: { data: [
      { id: "123", attributes: { ...attributes, previews: [{ url: "https://example.com/audio" }, { url: clip }] } },
      { id: "456", attributes: { ...attributes, url: "https://music.apple.com.example.com/song/test", previews: [{ url: "http://audio-ssl.itunes.apple.com/test" }] } },
    ] } },
  }));
  const [withClip, withoutClip] = await searchAppleTracks("se", "Test Signe");
  assert.equal(withClip.previewUrl, clip);
  assert.equal(withClip.providerUrl, link);
  assert.equal(withoutClip.previewUrl, undefined);
  assert.equal(withoutClip.providerUrl, undefined);
});
test("reads editable Apple library playlists and enriches songs without changing source order", async (context) => {
  const playlist = { id: "p.editable", type: "library-playlists", attributes: { name: "Studiofavoriter", canEdit: true } };
  const followed = { ...playlist, id: "p.followed", attributes: { name: "Följd spellista", canEdit: false } };
  const song = {
    id: "i.library-song",
    type: "library-songs",
    attributes: { name: "Kväll", artistName: "Signe", durationInMillis: 211_000, playParams: { catalogId: "123" } },
  };
  const localSong = {
    id: "i.local-song",
    type: "library-songs",
    attributes: { name: "Gryning", artistName: "Signe", durationInMillis: 190_000 },
  };
  const listing = "/v1/me/library/playlists";
  const trackPath = `${listing}/${playlist.id}/tracks`;
  const pages = new Map<string, object>([
    [listing, { data: [followed], next: `${listing}?offset=1` }],
    [`${listing}?offset=1`, { data: [playlist] }],
    [`${listing}/${playlist.id}`, { data: [playlist] }],
    [`${listing}/${followed.id}`, { data: [followed] }],
    [trackPath, { data: [song, { id: "i.video", type: "library-music-videos" }], next: `${trackPath}?offset=2` }],
    [`${trackPath}?offset=2`, { data: [localSong, song] }],
    ["/v1/catalog/se/songs?ids=123", { data: [{ id: "123", attributes: { isrc: "SEABC2600001" } }] }],
  ]);
  const requests: string[] = [];
  context.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname + url.search;
    requests.push(path);
    assert.equal(options.method, "GET");
    assert.equal(new Headers(options.headers).get("Music-User-Token"), url.pathname.startsWith("/v1/me") ? fakeToken : null);
    const payload = pages.get(path);
    assert.ok(payload, `Unexpected URL ${path}`);
    return Response.json(payload);
  });

  assert.deepEqual((await getApplePlaylists(fakeToken)).map(({ id }) => id), [playlist.id]);
  const result = await readApplePlaylist(playlist.id, fakeToken, "se");
  assert.deepEqual(result.tracks.map(({ track }) => track.id), ["i.library-song", "i.video", "i.local-song", "i.library-song"]);
  assert.deepEqual(result.tracks.map(({ track }) => track.isrc), ["SEABC2600001", undefined, undefined, "SEABC2600001"]);
  assert.equal(result.tracks[1]?.unavailable, true);
  assert.equal(result.tracks[2]?.unavailable, undefined);
  assert.equal(requests.filter((request) => request.startsWith("/v1/catalog/")).length, 1);
  await assert.rejects(() => readApplePlaylist(followed.id, fakeToken, "se"), { status: 403 });
});
