import { isDemoMode } from "@/lib/config";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import type { TransferHistoryResponse } from "@/lib/history-types";
import { previewStore } from "@/lib/preview-store";
import { transferProgress } from "@/lib/transfer";
import { browserSessionId, requireSession } from "@/lib/workflow-session";
import type { PreviewResponse } from "@/lib/workflow-types";

function accountScope({ direction, targetOnly }: PreviewResponse) {
  return `${direction}:${targetOnly ? "target" : "pair"}`;
}

export async function GET() {
  try {
    const body: TransferHistoryResponse = { demo: isDemoMode(), transfers: [] };
    const browserId = await browserSessionId();
    if (!browserId) return jsonResponse(body);

    const entries = previewStore().listTransfers(browserId);
    const scopes = new Map(entries.map(({ data }) => [accountScope(data), data]));
    const accounts = new Map(await Promise.all([...scopes].map(async ([scope, { direction, targetOnly }]) => {
      try {
        return [scope, (await requireSession(direction, targetOnly === true)).account] as const;
      } catch (error) {
        if (error instanceof AppError && (error.status === 401 || error.status === 503)) {
          return [scope, undefined] as const;
        }
        throw error;
      }
    })));

    body.transfers = entries
      .filter(({ data, account }) => accounts.get(accountScope(data)) === account)
      .map(({ data, transfer, expiresAt }) => ({ progress: transferProgress(data, transfer), expiresAt }));
    return jsonResponse(body);
  } catch (error) {
    return errorResponse(error);
  }
}
