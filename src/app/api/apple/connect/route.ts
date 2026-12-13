import { NextResponse } from "next/server";
import { verifyAppleMusicUserToken } from "@/lib/apple";
import { setAppleConnection } from "@/lib/apple-session";
import { assertSameOrigin, isDemoMode } from "@/lib/config";
import { AppError, errorResponse } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    if (isDemoMode()) throw new AppError("Account sign-in is disabled in demo mode.", 403);

    const body = await request.json().catch(() => null) as { musicUserToken?: unknown } | null;
    const token = body?.musicUserToken;
    if (typeof token !== "string" || !/^[A-Za-z0-9._~+/=-]{1,3800}$/.test(token)) {
      throw new AppError("Apple Music did not return valid account authorization.");
    }

    const { storefront } = await verifyAppleMusicUserToken(token);
    await setAppleConnection(token, storefront);
    return NextResponse.json({ storefront }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
