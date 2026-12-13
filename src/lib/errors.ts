import { NextResponse } from "next/server";

export class AppError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "AppError";
  }
}

export function jsonResponse<T>(body: T, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function errorResponse(error: unknown) {
  if (error instanceof AppError) return jsonResponse({ error: error.message }, error.status);
  return jsonResponse({ error: "An unexpected error occurred. Try again." }, 500);
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError("The request format is invalid.");
  }
  return body as Record<string, unknown>;
}
