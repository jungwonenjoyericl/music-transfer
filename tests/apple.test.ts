import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { beforeEach, test } from "node:test";
import {
  addApplePlaylistTracks,
  createApplePlaylist,
  followAppleArtist,
  getAppleLibraryAlbums,
  getApplePlaylists,
  getAppleRecentlyPlayedTracks,
  readApplePlaylist,
  saveAppleLibraryTracks,
  saveAppleLibraryAlbum,
  searchAppleArtists,
  searchAppleAlbums,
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
    message: /Apple Music denied access/,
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

  assert.deepEqual(await createApplePlaylist(fakeToken, "Test playlist"), playlist);
  await addApplePlaylistTracks(fakeToken, playlist.id, ["200", "100", "200"]);

  assert.deepEqual(requests, [
    {
      url: `${api}/me/library/playlists`,
      method: "POST",
      body: { attributes: { name: "Test playlist" } },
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

test("searches storefront catalog artists and restricts artist links to Apple hosts", async (context) => {
  const fetch = context.mock.method(globalThis, "fetch", async () => Response.json({
    results: { artists: { data: [
      { id: "123", attributes: {
        name: "Signe", url: "https://music.apple.com/se/artist/signe/123",
        artwork: { url: "https://is1-ssl.mzstatic.com/image/thumb/Music/image/{w}x{h}bb.jpg" },
      } },
      { id: "124", attributes: { name: "Signe", url: "https://music.apple.com.example.com/artist" } },
      { id: "r.library-only", attributes: { name: "Library artist" } },
    ] } },
  }));
  assert.deepEqual(await searchAppleArtists("se", "Signe & band"), [
    { id: "123", name: "Signe", url: "https://music.apple.com/se/artist/signe/123",
      artworkUrl: "https://is1-ssl.mzstatic.com/image/thumb/Music/image/160x160bb.jpg" },
    { id: "124", name: "Signe", url: undefined, artworkUrl: undefined },
  ]);
  const [input, options] = fetch.mock.calls[0].arguments;
  const { pathname, searchParams } = new URL(String(input));
  assert.equal(pathname, "/v1/catalog/se/search");
  assert.equal(searchParams.get("term"), "Signe & band");
  assert.equal(searchParams.get("types"), "artists");
  assert.equal(new Headers(options?.headers).get("Music-User-Token"), null);
});

test("sends a bodyless request to favorite a catalog artist and accepts 202", async (context) => {
  const fetch = context.mock.method(globalThis, "fetch", async () => new Response(null, { status: 202 }));

  await followAppleArtist(fakeToken, "123");
  const [input, options] = fetch.mock.calls[0].arguments;
  const { pathname, searchParams } = new URL(String(input));
  assert.equal(pathname, "/v1/me/favorites");
  assert.deepEqual([...searchParams], [["ids[artists]", "123"]]);
  assert.equal(options?.method, "POST");
  assert.equal(options?.body, undefined);
  const headers = new Headers(options?.headers);
  assert.equal(headers.get("Music-User-Token"), fakeToken);
  assert.match(headers.get("Authorization") ?? "", /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

  await assert.rejects(() => followAppleArtist(fakeToken, "r.library-only"), { status: 422 });
  assert.equal(fetch.mock.callCount(), 1);
});

test("verifies Apple library membership after the add-to-library request is accepted", async (context) => {
  const fetch = context.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    const url = new URL(input);
    assert.equal(new Headers(options.headers).get("Music-User-Token"), fakeToken);
    if (options.method === "POST") {
      assert.equal(url.pathname, "/v1/me/library");
      assert.equal(url.searchParams.get("ids[songs]"), "123,456");
      return new Response(null, { status: 202 });
    }
    assert.equal(url.pathname, "/v1/catalog/se/songs");
    assert.equal(url.searchParams.get("relate"), "library");
    assert.equal(url.searchParams.get("ids"), "123,456");
    return Response.json({ data: ["123", "456"].map((id) => ({
      id,
      relationships: { library: { data: [{ id: `i.${id}`, type: "library-songs" }] } },
    })) });
  });

  await saveAppleLibraryTracks(fakeToken, "se", ["123", "456", "123"]);
  assert.equal(fetch.mock.callCount(), 2);
});

test("keeps an Apple library write unconfirmed when the verification read fails", async (context) => {
  context.mock.method(globalThis, "fetch", async (_input: string, options: RequestInit) =>
    new Response(null, { status: options.method === "POST" ? 202 : 401 }),
  );
  await assert.rejects(() => saveAppleLibraryTracks(fakeToken, "se", ["123"]), {
    status: 502,
    message: /accepted the request but the tracks could not yet be confirmed/,
  });
});

test("reads library albums, preserves catalog editions, and verifies the selected album after saving", async (context) => {
  const album = { id: "l.collection", type: "library-albums", attributes: { name: "Quiet Rooms", artistName: "Signe Väst", trackCount: 7 } };
  const fetch = context.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    const url = new URL(input);
    const user = new Headers(options.headers).get("Music-User-Token");
    switch (url.pathname) {
      case "/v1/me/library/albums":
        assert.equal(user, fakeToken);
        return Response.json({ data: [album] });
      case "/v1/catalog/se/search":
        assert.equal(url.searchParams.get("types"), "albums");
        return Response.json({ results: { albums: { data: [
          { ...album, id: "123", type: "albums" },
          { ...album, id: "456", type: "albums", attributes: { ...album.attributes, name: "Quiet Rooms (Deluxe)", trackCount: 10 } },
        ] } } });
      case "/v1/me/library":
        assert.equal(options.method, "POST");
        assert.equal(user, fakeToken);
        assert.deepEqual([...url.searchParams], [["ids[albums]", "456"]]);
        return new Response(null, { status: 202 });
      case "/v1/catalog/se/albums":
        assert.equal(user, fakeToken);
        assert.equal(url.searchParams.get("relate"), "library");
        assert.equal(url.searchParams.get("ids"), "456");
        return Response.json({ data: [{ id: "456", relationships: { library: { data: [{ id: "l.deluxe", type: "library-albums" }] } } }] });
      default: throw new Error(`Unexpected URL ${url.pathname}`);
    }
  });
  assert.equal((await getAppleLibraryAlbums(fakeToken))[0].id, album.id);
  assert.deepEqual((await searchAppleAlbums("se", "Quiet Rooms")).map(({ id, trackCount }) => [id, trackCount]), [["123", 7], ["456", 10]]);
  await saveAppleLibraryAlbum(fakeToken, "se", "456");
  assert.equal(fetch.mock.callCount(), 4);
});

test("reads Apple Music recent tracks in the order returned by the service", async (context) => {
  const song = { id: "123", type: "songs", attributes: { name: "Quiet Rooms", artistName: "Signe Väst", isrc: "SEABC2600001" } };
  context.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    assert.equal(input, `${api}/me/recent/played/tracks?limit=30`);
    assert.equal(new Headers(options.headers).get("Music-User-Token"), fakeToken);
    return Response.json({ data: [song, { ...song, id: "456" }, song] });
  });
  assert.deepEqual((await getAppleRecentlyPlayedTracks(fakeToken, "se")).map(({ track }) => track.id), ["123", "456", "123"]);
});

test("reads editable Apple library playlists and enriches songs without changing source order", async (context) => {
  const playlist = { id: "p.editable", type: "library-playlists", attributes: { name: "Studio Favorites", canEdit: true } };
  const followed = { ...playlist, id: "p.followed", attributes: { name: "Followed playlist", canEdit: false } };
  const song = {
    id: "i.library-song",
    type: "library-songs",
    attributes: { name: "Evening", artistName: "Signe", durationInMillis: 211_000, playParams: { catalogId: "123" } },
  };
  const localSong = {
    id: "i.local-song",
    type: "library-songs",
    attributes: { name: "Dawn", artistName: "Signe", durationInMillis: 190_000 },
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
