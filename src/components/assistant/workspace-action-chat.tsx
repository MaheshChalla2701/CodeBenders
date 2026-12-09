"use client";

import Link from "next/link";
import { formatINR } from "@/lib/financial/money";
import { BILL_CATEGORIES, BILL_RECURRENCES } from "@/lib/schemas/bills";
import { PAYMENT_METHODS } from "@/lib/schemas/invoices";
import type {
  BillCategory,
  BillRecurrence,
  PaymentMethod,
} from "@/lib/assistant/workspace-actions";
import type {
  WorkspaceActionCard,
  WorkspaceActionOption,
  WorkspaceConfirmResult,
  WorkspacePrepareResult,
} from "@/lib/services/assistant-actions";
import { FALLBACK_ERROR } from "@/components/assistant/invoice-command-chat";

export type WorkspaceActionMessage = {
  id: string;
  text: string;
  card?: WorkspaceActionCard;
  choosePrompt?: string;
  options?: WorkspaceActionOption[];
  resolved?: boolean;
  link?: { href: string; label: string };
};

const METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  OTHER: "Other",
};

async function postActionJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: T;
    error?: { message?: string };
  } | null;
  if (!res.ok || !json || json.success !== true || json.data === undefined) {
    throw new Error(json?.error?.message ?? FALLBACK_ERROR);
  }
  return json.data;
}

export function prepareWorkspaceActionRequest(text: string): Promise<WorkspacePrepareResult> {
  return postActionJson<WorkspacePrepareResult>("/api/assistant/actions/prepare", { message: text });
}

export function confirmWorkspaceActionRequest(
  card: WorkspaceActionCard,
): Promise<WorkspaceConfirmResult> {
  switch (card.kind) {
    case "issue_invoice":
      return postActionJson<WorkspaceConfirmResult>("/api/assistant/actions/confirm", {
        action: "issue_invoice",
        invoiceId: card.invoiceId,
      });
    case "record_payment":
      return postActionJson<WorkspaceConfirmResult>("/api/assistant/actions/confirm", {
        action: "record_payment",
        invoiceId: card.invoiceId,
        amountRupees: card.amountPaise / 100,
        method: card.method,
        paymentDate: card.paymentDate,
        ...(card.referenceNumber?.trim() ? { referenceNumber: card.referenceNumber.trim() } : {}),
      });
    case "create_bill":
      return postActionJson<WorkspaceConfirmResult>("/api/assistant/actions/confirm", {
        action: "create_bill",
        title: card.title,
        category: card.category,
        amountRupees: card.amountPaise / 100,
        firstDueDate: card.firstDueDate,
        recurrence: card.recurrence,
      });
    case "pay_bill":
      return postActionJson<WorkspaceConfirmResult>("/api/assistant/actions/confirm", {
        action: "pay_bill",
        billId: card.billId,
        dueDate: card.dueDate,
      });
    case "create_customer":
      return postActionJson<WorkspaceConfirmResult>("/api/assistant/actions/confirm", {
        action: "create_customer",
        name: card.name,
        ...(card.email ? { email: card.email } : {}),
        ...(card.phone ? { phone: card.phone } : {}),
      });
  }
}

export function workspaceActionReply(
  id: string,
  result: Exclude<WorkspacePrepareResult, { status: "error" }>,
): WorkspaceActionMessage {
  if (result.status === "action-choose") {
    return {
      id,
      text: result.prompt,
      choosePrompt: result.prompt,
      options: result.options,
    };
  }
  return {
    id,
    text: "",
    card: result.card,
  };
}

export function WorkspaceActionMessageBody({
  message,
  pending,
  onChoose,
  onUpdateCard,
  onConfirm,
  onCancel,
}: {
  message: WorkspaceActionMessage;
  pending: boolean;
  onChoose: (option: WorkspaceActionOption) => void;
  onUpdateCard: (card: WorkspaceActionCard) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { card, options } = message;

  return (
    <>
      {message.text && <p>{message.text}</p>}

      {message.link && (
        <p>
          <Link
            href={message.link.href}
            className="inline-flex min-h-10 items-center rounded-lg bg-teal-50 px-3 font-semibold text-teal-700 underline decoration-teal-300 underline-offset-4 hover:bg-teal-100 focus:outline-none focus:ring-2 focus:ring-teal-700"
          >
            {message.link.label}
          </Link>
        </p>
      )}

      {options && options.length > 0 && !message.resolved && (
        <div className="flex flex-col gap-2">
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              disabled={pending}
              onClick={() => onChoose(option)}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm font-medium hover:border-slate-400 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900 disabled:opacity-50"
            >
              {option.label}
            </button>
          ))}
        </div>
      )}

      {card && !message.resolved && (
        <div className="space-y-3">
          {card.kind === "issue_invoice" && (
            <p>
              Issue draft invoice <strong>{card.invoiceNumber}</strong> for {card.customerName} (
              {formatINR(card.amountPaise)}, due {card.dueDate})? Issuing locks line items and
              includes it in receivables and cash forecasts.
            </p>
          )}

          {card.kind === "record_payment" && (
            <div className="space-y-2.5">
              <p>
                Record payment of <strong>{formatINR(card.amountPaise)}</strong> for{" "}
                <strong>{card.invoiceNumber}</strong> ({card.customerName}, {formatINR(card.outstandingPaise)} currently due) on {card.paymentDate}.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block text-xs font-medium text-slate-600">
                  Method
                  <select
                    value={card.method}
                    disabled={pending}
                    onChange={(event) =>
                      onUpdateCard({ ...card, method: event.target.value as PaymentMethod })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
                  >
                    {PAYMENT_METHODS.map((method) => (
                      <option key={method} value={method}>
                        {METHOD_LABELS[method]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-600">
                  Reference (optional)
                  <input
                    type="text"
                    value={card.referenceNumber ?? ""}
                    disabled={pending}
                    placeholder="UTR / ref"
                    onChange={(event) =>
                      onUpdateCard({ ...card, referenceNumber: event.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
                  />
                </label>
              </div>
            </div>
          )}

          {card.kind === "create_bill" && (
            <div className="space-y-2.5">
              <p>
                Add bill <strong>{card.title}</strong> for <strong>{formatINR(card.amountPaise)}</strong>, due{" "}
                {card.firstDueDate}.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block text-xs font-medium text-slate-600">
                  Category
                  <select
                    value={card.category}
                    disabled={pending}
                    onChange={(event) =>
                      onUpdateCard({ ...card, category: event.target.value as BillCategory })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
                  >
                    {BILL_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-600">
                  Repeats
                  <select
                    value={card.recurrence}
                    disabled={pending}
                    onChange={(event) =>
                      onUpdateCard({ ...card, recurrence: event.target.value as BillRecurrence })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
                  >
                    {BILL_RECURRENCES.map((recurrence) => (
                      <option key={recurrence} value={recurrence}>
                        {recurrence === "MONTHLY" ? "Monthly" : "One-time"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}

          {card.kind === "pay_bill" && (
            <p>
              Mark bill <strong>{card.title}</strong> (due {card.dueDate},{" "}
              {formatINR(card.amountPaise)}) as paid on {card.paidDate}?
            </p>
          )}

          {card.kind === "create_customer" && (
            <p>
              Create customer <strong>{card.name}</strong>
              {card.email ? ` · ${card.email}` : ""}
              {card.phone ? ` · ${card.phone}` : ""}?
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={onConfirm}
              className="min-h-11 rounded-lg bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-700 focus:ring-offset-2 disabled:opacity-50"
            >
              {card.kind === "issue_invoice"
                ? "Issue invoice"
                : card.kind === "record_payment"
                  ? "Confirm payment"
                  : card.kind === "create_bill"
                    ? "Save bill"
                    : card.kind === "pay_bill"
                      ? "Mark paid"
                      : "Create customer"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={onCancel}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900 disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
