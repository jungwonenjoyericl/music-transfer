import { assertSameOrigin } from "@/lib/config";
import { errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { browserSessionId, connectDemo, sessionStatus } from "@/lib/workflow-session";

export async function GET() {
  try {
    return jsonResponse(await sessionStatus());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const status = await connectDemo((await readJson(request)).provider);
    await browserSessionId(true);
    return jsonResponse(status);
  } catch (error) {
    return errorResponse(error);
  }
}
