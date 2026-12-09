import {
  errorResponse,
  fieldErrorsFrom,
  forbiddenResponse,
  isForbiddenOrigin,
  jsonResponse,
  readJsonBody,
  serviceErrorResponse,
} from "@/lib/api/respond";
import { isInvoiceCommandText } from "@/lib/assistant/invoice-command";
import { assistantPrepareSchema } from "@/lib/schemas/assistant-actions";
import { prepareInvoiceCommand, prepareWorkspaceAction } from "@/lib/services/assistant-actions";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (isForbiddenOrigin(request)) {
      return forbiddenResponse();
    }
    const body = await readJsonBody(request);
    if (!body.ok) {
      return body.response;
    }
    const parsed = assistantPrepareSchema.safeParse(body.body);
    if (!parsed.success) {
      return errorResponse(
        "VALIDATION_ERROR",
        "Please correct the highlighted fields.",
        fieldErrorsFrom(parsed.error.issues),
      );
    }
    const message = parsed.data.message;
    const data = isInvoiceCommandText(message)
      ? await prepareInvoiceCommand(message)
      : await prepareWorkspaceAction(message);
    return jsonResponse({ success: true, data });
  } catch (error) {
    return serviceErrorResponse(error);
  }
}
