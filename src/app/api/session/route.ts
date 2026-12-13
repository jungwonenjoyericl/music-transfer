import { assertSameOrigin } from "@/lib/config";
import { errorResponse, jsonResponse, readJson } from "@/lib/errors";
import { connectDemo, sessionStatus } from "@/lib/workflow-session";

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
    return jsonResponse(await connectDemo((await readJson(request)).provider));
  } catch (error) {
    return errorResponse(error);
  }
}
