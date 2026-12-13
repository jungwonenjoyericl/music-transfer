import assert from "node:assert/strict";
import test from "node:test";
import { verifySoundCloudAccount } from "../src/lib/soundcloud";
import { exchangeSoundCloudCode } from "../src/lib/soundcloud-auth";

test("SoundCloud exchanges the code with the PKCE verifier and exact redirect URI", async (context) => {
  process.env.SOUNDCLOUD_CLIENT_ID = "test-client";
  process.env.SOUNDCLOUD_CLIENT_SECRET = "test-secret";
  process.env.APP_ORIGIN = "https://musictransfer.example";
  const token = { access_token: "mock-access", refresh_token: "mock-refresh", expires_in: 3600 };
  const fetch = context.mock.method(globalThis, "fetch", async () => Response.json(token));

  assert.deepEqual(await exchangeSoundCloudCode("mock-code", "mock-verifier"), token);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), "https://secure.soundcloud.com/oauth/token");
  assert.equal(options?.method, "POST");
  assert.equal(options?.redirect, "error");
  assert.deepEqual(Object.fromEntries(options?.body as URLSearchParams), {
    grant_type: "authorization_code",
    code: "mock-code",
    code_verifier: "mock-verifier",
    client_id: "test-client",
    client_secret: "test-secret",
    redirect_uri: "https://musictransfer.example/api/soundcloud/callback",
  });
});

test("SoundCloud verifies the account via the OAuth header and canonical user URN", async (context) => {
  const fetch = context.mock.method(globalThis, "fetch", async () => Response.json({
    urn: "soundcloud:users:42",
    username: "test user",
  }));
  assert.equal(await verifySoundCloudAccount("mock-access"), "soundcloud:users:42");
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), "https://api.soundcloud.com/me");
  assert.equal(new Headers(options?.headers).get("Authorization"), "OAuth mock-access");
  assert.equal(options?.redirect, "error");
});
