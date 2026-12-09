import { randomUUID } from "node:crypto";
import { isValidISODate, todayKolkata } from "@/lib/financial/dates";
import { formatINR, rupeesToPaise } from "@/lib/financial/money";
import {
  matchCustomers,
  normaliseName,
  parseInvoiceCommand,
  type CustomerCandidate,
} from "@/lib/assistant/invoice-command";
import {
  parseWorkspaceAction,
  type BillCategory,
  type BillRecurrence,
  type PaymentMethod,
} from "@/lib/assistant/workspace-actions";
import type { AssistantWorkspaceConfirmInput } from "@/lib/schemas/assistant-actions";
import { createBill, getBillDetail, listBillOccurrences, payOccurrence } from "@/lib/services/bills";
import { createCustomer, getCustomerDetail, listCustomers } from "@/lib/services/customers";
import { ServiceError, notFound } from "@/lib/services/errors";
import { createDraft, getInvoiceDetail, issueInvoice, listInvoices, recordPayment } from "@/lib/services/invoices";

const PAYMENT_TERM_DAYS = 14;
const BILL_DEFAULT_TERM_DAYS = 7;
const MAX_RUPEES = 10_000_000;
const DESCRIPTION = "Services (from assistant command)";

export type WorkspaceActionCard =
  | {
      kind: "issue_invoice";
      invoiceId: string;
      invoiceNumber: string;
      customerName: string;
      amountPaise: number;
      dueDate: string;
    }
  | {
      kind: "record_payment";
      invoiceId: string;
      invoiceNumber: string;
      customerName: string;
      amountPaise: number;
      outstandingPaise: number;
      method: PaymentMethod;
      paymentDate: string;
      referenceNumber?: string;
    }
  | {
      kind: "create_bill";
      title: string;
      category: BillCategory;
      amountPaise: number;
      firstDueDate: string;
      recurrence: BillRecurrence;
    }
  | {
      kind: "pay_bill";
      billId: string;
      title: string;
      dueDate: string;
      amountPaise: number;
      paidDate: string;
    }
  | {
      kind: "create_customer";
      name: string;
      email?: string;
      phone?: string;
    };

export type WorkspaceActionOption = {
  id: string;
  label: string;
  card: WorkspaceActionCard;
};

export type WorkspacePrepareResult =
  | { status: "error"; message: string }
  | { status: "action-ready"; card: WorkspaceActionCard }
  | { status: "action-choose"; prompt: string; options: WorkspaceActionOption[] };

export type WorkspaceConfirmResult = {
  message: string;
  link: { href: string; label: string };
  invoiceId?: string;
};

export type PrepareResult =
  | { status: "error"; message: string }
  | {
      status: "choose";
      amountPaise: number;
      customerQuery: string;
      options: CustomerCandidate[];
      issueDate: string;
      dueDate: string;
      dueDateIsDefault: boolean;
    }
  | {
      status: "new-customer";
      amountPaise: number;
      customerName: string;
      issueDate: string;
      dueDate: string;
      dueDateIsDefault: boolean;
    }
  | {
      status: "ready";
      amountPaise: number;
      customer: CustomerCandidate;
      summary: {
        customerName: string;
        amountPaise: number;
        issueDate: string;
        dueDate: string;
        dueDateIsDefault: boolean;
        description: string;
      };
    };

/**
 * Adds whole days to a YYYY-MM-DD string using UTC date arithmetic (no timezone drift).
 */
function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Parses a natural-language invoice command and matches the customer. Writes nothing.
 */
export async function prepareInvoiceCommand(message: string): Promise<PrepareResult> {
  const parsed = parseInvoiceCommand(message);
  if ("error" in parsed) {
    return { status: "error", message: parsed.error };
  }

  const rows = await listCustomers();
  const candidates: CustomerCandidate[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    companyName: row.companyName,
  }));

  const issueDate = todayKolkata();
  const dueDate = parsed.dueDate ?? addDays(issueDate, PAYMENT_TERM_DAYS);
  const dueDateIsDefault = parsed.dueDate === undefined;
  if (dueDate < issueDate) {
    return { status: "error", message: "Due date cannot be before the issue date" };
  }

  const match = matchCustomers(parsed.customerQuery, candidates);
  if (match.kind === "none") {
    return {
      status: "new-customer",
      amountPaise: parsed.amountPaise,
      customerName: parsed.customerQuery,
      issueDate,
      dueDate,
      dueDateIsDefault,
    };
  }
  if (match.kind === "choose") {
    return {
      status: "choose",
      amountPaise: parsed.amountPaise,
      customerQuery: parsed.customerQuery,
      options: match.options,
      issueDate,
      dueDate,
      dueDateIsDefault,
    };
  }

  return {
    status: "ready",
    amountPaise: parsed.amountPaise,
    customer: match.customer,
    summary: {
      customerName: match.customer.name,
      amountPaise: parsed.amountPaise,
      issueDate,
      dueDate,
      dueDateIsDefault,
      description: DESCRIPTION,
    },
  };
}

/**
 * Creates the DRAFT invoice after the user confirms. Creates the customer first when
 * newCustomerName is given. Exactly one of customerId or newCustomerName must be set.
 */
export async function confirmInvoiceCommand(input: {
  customerId?: string;
  newCustomerName?: string;
  amountRupees: number;
  dueDate?: string;
}): Promise<{ invoiceId: string; invoiceNumber: string }> {
  if (!Number.isFinite(input.amountRupees) || input.amountRupees <= 0 || input.amountRupees > MAX_RUPEES) {
    throw new ServiceError("VALIDATION_ERROR", "Amount must be more than 0 and at most 10000000 rupees", {
      amountRupees: ["Amount must be more than 0 and at most 10000000 rupees"],
    });
  }
  const hasCustomerId = input.customerId !== undefined;
  const hasNewName = input.newCustomerName !== undefined;
  if (hasCustomerId === hasNewName) {
    throw new ServiceError("VALIDATION_ERROR", "Provide exactly one of customerId or newCustomerName");
  }

  const issueDate = todayKolkata();
  const dueDate = input.dueDate ?? addDays(issueDate, PAYMENT_TERM_DAYS);
  if (!isValidISODate(dueDate) || dueDate < issueDate) {
    throw new ServiceError("VALIDATION_ERROR", "Due date must be a valid date on or after the issue date", {
      dueDate: ["Due date must be a valid date on or after the issue date"],
    });
  }

  let customerId: string;
  if (input.customerId !== undefined) {
    const detail = await getCustomerDetail(input.customerId);
    if (detail.customer.archivedAt !== null) {
      throw notFound("Customer");
    }
    customerId = detail.customer.id;
  } else {
    const created = await createCustomer({ name: input.newCustomerName ?? "" });
    customerId = created.id;
  }

  const invoice = await createDraft({
    customerId,
    invoiceNumber: undefined,
    issueDate,
    dueDate,
    expectedCollectionDate: null,
    notes: undefined,
    paymentInstructions: undefined,
    items: [
      {
        description: DESCRIPTION,
        quantityMilli: 1000,
        unitPricePaise: rupeesToPaise(input.amountRupees),
      },
    ],
  });

  return { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber };
}

function matchBillTitle(query: string, title: string): number {
  const q = normaliseName(query);
  const t = normaliseName(title);
  if (!q || !t) return 0;
  if (q === t) return 100;
  if (t.includes(q) || q.includes(t)) return 80;
  const qTokens = q.split(" ");
  const tTokens = t.split(" ");
  if (qTokens.every((token) => tTokens.includes(token))) return 60;
  return 0;
}

export async function prepareWorkspaceAction(message: string): Promise<WorkspacePrepareResult> {
  const parsed = parseWorkspaceAction(message);
  if (parsed.kind === "error") {
    return { status: "error", message: parsed.message };
  }

  const today = todayKolkata();

  switch (parsed.kind) {
    case "issue_invoice": {
      const invoices = await listInvoices();
      if (parsed.invoiceNumber) {
        const match = invoices.find(
          (inv) => inv.invoiceNumber.toUpperCase() === parsed.invoiceNumber,
        );
        if (!match) {
          return { status: "error", message: `No invoice ${parsed.invoiceNumber} was found.` };
        }
        if (match.lifecycle !== "DRAFT") {
          return {
            status: "error",
            message: `Invoice ${match.invoiceNumber} is already issued.`,
          };
        }
        return {
          status: "action-ready",
          card: {
            kind: "issue_invoice",
            invoiceId: match.id,
            invoiceNumber: match.invoiceNumber,
            customerName: match.customer.name,
            amountPaise: match.totalPaise,
            dueDate: match.dueDate,
          },
        };
      }

      const drafts = invoices.filter((inv) => inv.lifecycle === "DRAFT");
      if (drafts.length === 0) {
        return { status: "error", message: "There are no draft invoices to issue right now." };
      }
      if (drafts.length === 1) {
        const only = drafts[0];
        return {
          status: "action-ready",
          card: {
            kind: "issue_invoice",
            invoiceId: only.id,
            invoiceNumber: only.invoiceNumber,
            customerName: only.customer.name,
            amountPaise: only.totalPaise,
            dueDate: only.dueDate,
          },
        };
      }
      return {
        status: "action-choose",
        prompt: "Which draft invoice would you like to issue?",
        options: drafts.slice(0, 5).map((draft) => ({
          id: draft.id,
          label: `${draft.invoiceNumber} · ${draft.customer.name} · ${formatINR(draft.totalPaise)}`,
          card: {
            kind: "issue_invoice",
            invoiceId: draft.id,
            invoiceNumber: draft.invoiceNumber,
            customerName: draft.customer.name,
            amountPaise: draft.totalPaise,
            dueDate: draft.dueDate,
          },
        })),
      };
    }

    case "record_payment": {
      const invoices = await listInvoices();
      if (parsed.invoiceNumber) {
        const match = invoices.find(
          (inv) => inv.invoiceNumber.toUpperCase() === parsed.invoiceNumber,
        );
        if (!match) {
          return { status: "error", message: `No invoice ${parsed.invoiceNumber} was found.` };
        }
        if (match.lifecycle !== "ISSUED") {
          return {
            status: "error",
            message: `Issue invoice ${match.invoiceNumber} before recording a payment.`,
          };
        }
        if (match.outstandingPaise <= 0) {
          return {
            status: "error",
            message: `Invoice ${match.invoiceNumber} is already fully paid.`,
          };
        }
        const amountPaise = parsed.amountPaise ?? match.outstandingPaise;
        if (amountPaise > match.outstandingPaise) {
          return {
            status: "error",
            message: `Payment of ${formatINR(amountPaise)} exceeds the outstanding balance of ${formatINR(match.outstandingPaise)} on ${match.invoiceNumber}.`,
          };
        }
        return {
          status: "action-ready",
          card: {
            kind: "record_payment",
            invoiceId: match.id,
            invoiceNumber: match.invoiceNumber,
            customerName: match.customer.name,
            amountPaise,
            outstandingPaise: match.outstandingPaise,
            method: parsed.method,
            paymentDate: today,
          },
        };
      }

      const openIssued = invoices.filter(
        (inv) => inv.lifecycle === "ISSUED" && inv.outstandingPaise > 0,
      );
      if (openIssued.length === 0) {
        return { status: "error", message: "There are no unpaid issued invoices to record a payment for." };
      }
      if (openIssued.length === 1) {
        const only = openIssued[0];
        const amountPaise = parsed.amountPaise ?? only.outstandingPaise;
        if (amountPaise > only.outstandingPaise) {
          return {
            status: "error",
            message: `Payment of ${formatINR(amountPaise)} exceeds the outstanding balance of ${formatINR(only.outstandingPaise)} on ${only.invoiceNumber}.`,
          };
        }
        return {
          status: "action-ready",
          card: {
            kind: "record_payment",
            invoiceId: only.id,
            invoiceNumber: only.invoiceNumber,
            customerName: only.customer.name,
            amountPaise,
            outstandingPaise: only.outstandingPaise,
            method: parsed.method,
            paymentDate: today,
          },
        };
      }
      const eligible = openIssued.filter(
        (inv) => parsed.amountPaise === undefined || parsed.amountPaise <= inv.outstandingPaise,
      );
      if (eligible.length === 0) {
        return {
          status: "error",
          message: `No open invoice has an outstanding balance of at least ${formatINR(parsed.amountPaise!)}.`,
        };
      }
      return {
        status: "action-choose",
        prompt: "Which invoice is this payment for?",
        options: eligible.slice(0, 5).map((inv) => ({
          id: inv.id,
          label: `${inv.invoiceNumber} · ${inv.customer.name} · ${formatINR(inv.outstandingPaise)} due`,
          card: {
            kind: "record_payment",
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            customerName: inv.customer.name,
            amountPaise: parsed.amountPaise ?? inv.outstandingPaise,
            outstandingPaise: inv.outstandingPaise,
            method: parsed.method,
            paymentDate: today,
          },
        })),
      };
    }

    case "create_bill": {
      const firstDueDate = parsed.dueDate ?? addDays(today, BILL_DEFAULT_TERM_DAYS);
      return {
        status: "action-ready",
        card: {
          kind: "create_bill",
          title: parsed.title,
          category: parsed.category,
          amountPaise: parsed.amountPaise,
          firstDueDate,
          recurrence: parsed.recurrence,
        },
      };
    }

    case "pay_bill": {
      const rows = await listBillOccurrences({
        from: addDays(today, -365),
        to: addDays(today, 90),
      });
      const unpaid = rows.filter((row) => row.status !== "PAID");
      const scored = unpaid
        .map((row) => ({ row, score: matchBillTitle(parsed.billQuery, row.title) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.row.dueDate.localeCompare(b.row.dueDate));

      if (scored.length === 0) {
        return {
          status: "error",
          message: `No unpaid bill matching "${parsed.billQuery}" was found.`,
        };
      }
      const topScore = scored[0].score;
      const topMatches = scored.filter((entry) => entry.score === topScore);
      if (topMatches.length === 1) {
        const match = topMatches[0].row;
        return {
          status: "action-ready",
          card: {
            kind: "pay_bill",
            billId: match.billId,
            title: match.title,
            dueDate: match.dueDate,
            amountPaise: match.amountPaise,
            paidDate: today,
          },
        };
      }
      return {
        status: "action-choose",
        prompt: "Which bill occurrence would you like to mark paid?",
        options: scored.slice(0, 5).map(({ row }) => ({
          id: `${row.billId}:${row.dueDate}`,
          label: `${row.title} · due ${row.dueDate} · ${formatINR(row.amountPaise)}`,
          card: {
            kind: "pay_bill",
            billId: row.billId,
            title: row.title,
            dueDate: row.dueDate,
            amountPaise: row.amountPaise,
            paidDate: today,
          },
        })),
      };
    }

    case "create_customer": {
      const customers = await listCustomers();
      const targetNorm = normaliseName(parsed.name);
      const existing = customers.find((c) => normaliseName(c.name) === targetNorm);
      if (existing) {
        return {
          status: "error",
          message: `Customer "${existing.name}" already exists.`,
        };
      }
      return {
        status: "action-ready",
        card: {
          kind: "create_customer",
          name: parsed.name,
          ...(parsed.email ? { email: parsed.email } : {}),
          ...(parsed.phone ? { phone: parsed.phone } : {}),
        },
      };
    }
  }
}

export async function confirmWorkspaceAction(
  input: AssistantWorkspaceConfirmInput,
): Promise<WorkspaceConfirmResult> {
  switch (input.action) {
    case "issue_invoice": {
      const issued = await issueInvoice(input.invoiceId);
      return {
        invoiceId: issued.id,
        message: `Issued invoice ${issued.invoiceNumber} for ${issued.customer.name} (${formatINR(issued.totalPaise)}). It is now included in receivables and forecasts.`,
        link: { href: `/invoices/${issued.id}`, label: "View invoice" },
      };
    }

    case "record_payment": {
      const paymentDate = input.paymentDate ?? todayKolkata();
      const amountPaise = rupeesToPaise(input.amountRupees);
      const result = await recordPayment(input.invoiceId, {
        amountPaise,
        paymentDate,
        method: input.method,
        referenceNumber: input.referenceNumber || null,
        notes: "Recorded via CashPilot Assistant",
        idempotencyKey: randomUUID(),
      });
      const detail = await getInvoiceDetail(input.invoiceId);
      return {
        invoiceId: detail.id,
        message: `Recorded ${formatINR(result.payment.amountPaise)} payment on ${detail.invoiceNumber}. Remaining balance: ${formatINR(result.outstandingPaise)}.`,
        link: { href: `/invoices/${detail.id}`, label: "View invoice" },
      };
    }

    case "create_bill": {
      const bill = await createBill({
        title: input.title,
        category: input.category,
        defaultAmountPaise: rupeesToPaise(input.amountRupees),
        firstDueDate: input.firstDueDate,
        recurrence: input.recurrence,
        notes: null,
      });
      return {
        message: `Saved bill "${bill.title}" for ${formatINR(bill.defaultAmountPaise)} due ${bill.firstDueDate}.`,
        link: { href: "/bills", label: "View bills" },
      };
    }

    case "pay_bill": {
      await payOccurrence(input.billId, input.dueDate, {
        dueDate: input.dueDate,
        paidDate: todayKolkata(),
        amountPaise: undefined,
      });
      const detail = await getBillDetail(input.billId, {
        from: input.dueDate,
        to: input.dueDate,
      });
      return {
        message: `Marked bill "${detail.title}" (due ${input.dueDate}) as paid.`,
        link: { href: "/bills", label: "View bills" },
      };
    }

    case "create_customer": {
      const created = await createCustomer({
        name: input.name,
        ...(input.companyName ? { companyName: input.companyName } : {}),
        ...(input.email ? { email: input.email } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
      });
      return {
        message: `Created customer "${created.name}".`,
        link: { href: `/customers/${created.id}`, label: "View customer" },
      };
    }
  }
}
