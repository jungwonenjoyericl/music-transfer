import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyYouTubeAccount } from "../src/lib/youtube";
import { exchangeYouTubeCode } from "../src/lib/youtube-auth";

test("identifies the authorized YouTube channel through the official API", async (context) => {
  const request = context.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    assert.equal(input.origin, "https://youtube.googleapis.com");
    assert.equal(input.pathname, "/youtube/v3/channels");
    assert.equal(input.searchParams.get("mine"), "true");
    assert.equal(input.searchParams.get("part"), "id");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test-access");
    return Response.json({ items: [{ id: "UC_test_channel" }] });
  });

  assert.equal(await verifyYouTubeAccount("test-access"), "UC_test_channel");
  assert.equal(request.mock.callCount(), 1);
});

test("rejects a Google account without a YouTube channel", async (context) => {
  context.mock.method(globalThis, "fetch", async () => Response.json({ items: [] }));
  await assert.rejects(() => verifyYouTubeAccount("test-access"), { status: 403 });
});

test("exchanges the code with its PKCE verifier and requires a write scope for YouTube targets", async (context) => {
  const previous = {
    clientId: process.env.YOUTUBE_CLIENT_ID,
    clientSecret: process.env.YOUTUBE_CLIENT_SECRET,
    origin: process.env.APP_ORIGIN,
  };
  context.after(() => {
    for (const [key, value] of Object.entries({
      YOUTUBE_CLIENT_ID: previous.clientId, YOUTUBE_CLIENT_SECRET: previous.clientSecret, APP_ORIGIN: previous.origin,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.YOUTUBE_CLIENT_ID = "test-client";
  process.env.YOUTUBE_CLIENT_SECRET = "test-secret";
  process.env.APP_ORIGIN = "http://127.0.0.1:3000";
  const request = context.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    assert.equal(input, "https://oauth2.googleapis.com/token");
    assert.equal(init.method, "POST");
    assert.ok(init.body instanceof URLSearchParams);
    assert.deepEqual(Object.fromEntries(init.body), {
      grant_type: "authorization_code",
      code: "test-code",
      code_verifier: "test-verifier",
      redirect_uri: "http://127.0.0.1:3000/api/youtube/callback",
      client_id: "test-client",
      client_secret: "test-secret",
    });
    return Response.json({
      access_token: "test-access",
      refresh_token: "test-refresh",
      expires_in: 3600,
      scope: "https://www.googleapis.com/auth/youtube.readonly",
    });
  });
  const result = await exchangeYouTubeCode("test-code", "youtube-to-apple", "test-verifier");
  assert.equal(result.refresh_token, "test-refresh");
  await assert.rejects(() => exchangeYouTubeCode("test-code", "apple-to-youtube", "test-verifier"), { status: 403 });
  assert.equal(request.mock.callCount(), 2);
});
