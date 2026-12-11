import assert from "node:assert/strict";
import test from "node:test";
import { exchangeSpotifyCode } from "../src/lib/spotify-auth";

test("Spotify artist consent requires read access and only requires follow access for a destination", async (context) => {
  const previous = {
    SPOTIFY_CLIENT_ID: process.env.SPOTIFY_CLIENT_ID,
    SPOTIFY_CLIENT_SECRET: process.env.SPOTIFY_CLIENT_SECRET,
  };
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.SPOTIFY_CLIENT_ID = "test-client";
  process.env.SPOTIFY_CLIENT_SECRET = "test-secret";

  const playlistRead = ["playlist-read-private", "playlist-read-collaborative"];
  let scopes = [...playlistRead];
  context.mock.method(globalThis, "fetch", async () => Response.json({
    access_token: "mock-access",
    refresh_token: "mock-refresh",
    expires_in: 3600,
    scope: scopes.join(" "),
  }));

  await assert.rejects(() => exchangeSpotifyCode("mock-code", "spotify-to-soundcloud", "artists"), { status: 403 });
  scopes = [...playlistRead, "user-follow-read"];
  assert.equal((await exchangeSpotifyCode("mock-code", "spotify-to-soundcloud", "artists")).refresh_token, "mock-refresh");
  await assert.rejects(() => exchangeSpotifyCode("mock-code", "soundcloud-to-spotify", "artists"), { status: 403 });
  scopes = [...scopes, "user-follow-modify"];
  assert.equal((await exchangeSpotifyCode("mock-code", "soundcloud-to-spotify", "artists")).refresh_token, "mock-refresh");
  await assert.rejects(() => exchangeSpotifyCode("mock-code", "soundcloud-to-spotify", "playlists"), { status: 403 });
});

test("Spotify saved-song consent distinguishes library reads from writes", async (context) => {
  const previous = {
    SPOTIFY_CLIENT_ID: process.env.SPOTIFY_CLIENT_ID,
    SPOTIFY_CLIENT_SECRET: process.env.SPOTIFY_CLIENT_SECRET,
  };
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.SPOTIFY_CLIENT_ID = "test-client";
  process.env.SPOTIFY_CLIENT_SECRET = "test-secret";

  const playlistRead = ["playlist-read-private", "playlist-read-collaborative"];
  let scopes = [...playlistRead];
  context.mock.method(globalThis, "fetch", async () => Response.json({
    access_token: "mock-access", refresh_token: "mock-refresh", expires_in: 3600, scope: scopes.join(" "),
  }));

  await assert.rejects(() => exchangeSpotifyCode("mock-code", "spotify-to-soundcloud", "saved-songs"), { status: 403 });
  scopes = [...playlistRead, "user-library-read"];
  assert.equal((await exchangeSpotifyCode("mock-code", "spotify-to-soundcloud", "saved-songs")).refresh_token, "mock-refresh");
  scopes = [...playlistRead, "playlist-modify-private"];
  await assert.rejects(() => exchangeSpotifyCode("mock-code", "soundcloud-to-spotify", "saved-songs"), { status: 403 });
  scopes.push("user-library-modify");
  assert.equal((await exchangeSpotifyCode("mock-code", "soundcloud-to-spotify", "saved-songs")).refresh_token, "mock-refresh");

  scopes = [...playlistRead, "user-library-read"];
  await exchangeSpotifyCode("mock-code", "spotify-to-apple", "albums");
  await assert.rejects(() => exchangeSpotifyCode("mock-code", "apple-to-spotify", "albums"), { status: 403 });
  scopes = [...playlistRead, "user-library-modify"];
  await exchangeSpotifyCode("mock-code", "apple-to-spotify", "albums");
  scopes = [...playlistRead, "user-read-recently-played"];
  await exchangeSpotifyCode("mock-code", "spotify-to-apple", "recently-played");
  await assert.rejects(() => exchangeSpotifyCode("mock-code", "spotify-to-apple", "top-tracks"), { status: 403 });
  scopes = [...playlistRead, "user-top-read"];
  await exchangeSpotifyCode("mock-code", "spotify-to-apple", "top-tracks");
});
