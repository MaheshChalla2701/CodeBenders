import { revalidatePath } from "next/cache";
import {
  errorResponse,
  fieldErrorsFrom,
  forbiddenResponse,
  isForbiddenOrigin,
  jsonResponse,
  readJsonBody,
  serviceErrorResponse,
} from "@/lib/api/respond";
import {
  assistantConfirmSchema,
  assistantWorkspaceConfirmSchema,
} from "@/lib/schemas/assistant-actions";
import {
  confirmInvoiceCommand,
  confirmWorkspaceAction,
} from "@/lib/services/assistant-actions";

export const runtime = "nodejs";

function revalidateAppPages(invoiceId?: string) {
  const paths = ["/invoices", "/customers", "/bills", "/dashboard", "/forecast"];
  if (invoiceId) paths.push(`/invoices/${invoiceId}`);
  for (const path of paths) {
    revalidatePath(path);
  }
}

export async function POST(request: Request) {
  try {
    if (isForbiddenOrigin(request)) {
      return forbiddenResponse();
    }
    const body = await readJsonBody(request);
    if (!body.ok) {
      return body.response;
    }

    const rawBody = body.body as Record<string, unknown> | null;
    if (rawBody && typeof rawBody === "object" && typeof rawBody.action === "string") {
      const parsed = assistantWorkspaceConfirmSchema.safeParse(rawBody);
      if (!parsed.success) {
        return errorResponse(
          "VALIDATION_ERROR",
          "Please correct the highlighted fields.",
          fieldErrorsFrom(parsed.error.issues),
        );
      }
      const data = await confirmWorkspaceAction(parsed.data);
      revalidateAppPages(data.invoiceId);
      return jsonResponse({ success: true, data }, 201);
    }

    const parsed = assistantConfirmSchema.safeParse(body.body);
    if (!parsed.success) {
      return errorResponse(
        "VALIDATION_ERROR",
        "Please correct the highlighted fields.",
        fieldErrorsFrom(parsed.error.issues),
      );
    }
    const data = await confirmInvoiceCommand(parsed.data);
    revalidateAppPages(data.invoiceId);
    return jsonResponse({ success: true, data }, 201);
  } catch (error) {
    return serviceErrorResponse(error);
  }
}
