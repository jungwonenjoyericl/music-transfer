import { NextResponse } from "next/server";
import { getAppleDeveloperToken } from "@/lib/apple";
import { appOrigin, isDemoMode } from "@/lib/config";
import { AppError, errorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    if (isDemoMode()) throw new AppError("Account sign-in is disabled in demo mode.", 403);
    return NextResponse.json(
      { developerToken: getAppleDeveloperToken(appOrigin()) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
