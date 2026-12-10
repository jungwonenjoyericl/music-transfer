export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function requestJson<T>(path: string, fallback: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, cache: "no-store" });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !body) {
    const message = typeof body === "object" && body !== null && "error" in body
      ? body.error
      : undefined;
    throw new RequestError(typeof message === "string" ? message : fallback, response.status);
  }
  return body as T;
}

export function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function errorText(error: unknown, fallback: string) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : fallback;
}
