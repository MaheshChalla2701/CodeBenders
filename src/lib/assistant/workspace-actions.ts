import { isValidISODate } from "@/lib/financial/dates";
import { isInvoiceCommandText } from "@/lib/assistant/invoice-command";
import type { BILL_CATEGORIES, BILL_RECURRENCES } from "@/lib/schemas/bills";
import type { PAYMENT_METHODS } from "@/lib/schemas/invoices";

export type BillCategory = (typeof BILL_CATEGORIES)[number];
export type BillRecurrence = (typeof BILL_RECURRENCES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type ParsedWorkspaceAction =
  | { kind: "issue_invoice"; invoiceNumber?: string }
  | {
      kind: "record_payment";
      invoiceNumber?: string;
      amountPaise?: number;
      method: PaymentMethod;
    }
  | {
      kind: "create_bill";
      title: string;
      category: BillCategory;
      amountPaise: number;
      dueDate?: string;
      recurrence: BillRecurrence;
    }
  | { kind: "pay_bill"; billQuery: string }
  | {
      kind: "create_customer";
      name: string;
      email?: string;
      phone?: string;
    }
  | { kind: "error"; message: string };

const INVOICE_NUMBER_RE = /\b(INV-[A-Z0-9_-]+)\b/i;
const AMOUNT_RE = /(?:rs\.?\s*|₹\s*)?(\d[\d,]*(?:\.\d{1,2})?)/i;
const DUE_DATE_CLAUSE_RE =
  /\b(?:due(?:\s+date)?(?:\s+(?:is|on))?|with\s+(?:a\s+)?due\s+date)\s*:?\s*(\d{4}-\d{2}-\d{2})\b/i;
const EMAIL_RE = /\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i;
const PHONE_RE = /\b(?:phone|mobile|tel|call)\s*:?\s*(\+?\d[\d\s-]{6,18}\d)\b/i;

const QUESTION_START_RE = /^(?:which|what|who|when|where|why|how|will|can|could|would|do|does|did|is|are|show|list|tell)\b/i;
const ISSUE_INVOICE_RE =
  /^(?:please\s+)?(?:issue|finalize|finalise|publish|send\s+out)\s+(?:(?:the|a)\s+)?(?:(?:draft\s+)?invoice(?:\s+INV-[A-Z0-9_-]+)?|INV-[A-Z0-9_-]+)\s*$|^\s*mark\s+(?:invoice\s+)?INV-[A-Z0-9_-]+\s+(?:as\s+)?issued\s*$/i;
const RECORD_PAYMENT_RE =
  /\b(?:record|log|add|register|receive|received)\s+(?:a\s+)?payment\b|\b(?:pay|settle)\s+(?:the\s+)?invoice\b|\bmark\s+(?:invoice\s+)?INV-[A-Z0-9_-]+\s+(?:as\s+)?paid\b/i;
const PAY_BILL_RE =
  /^(?:please\s+)?(?:pay|mark\s+(?:as\s+)?paid)\s+(?:the\s+)?(?:bill|expense)\b|\bmark\s+(?:the\s+)?(?:bill|expense)\s+.+\s+(?:as\s+)?paid\b/i;
const CREATE_BILL_RE =
  /^(?:please\s+)?(?:add|create|make|new|record|log|schedule)\s+(?:a\s+|an\s+)?(?:monthly\s+|recurring\s+)?(?:bill|expense)\b/i;
const CREATE_CUSTOMER_RE =
  /^(?:please\s+)?(?:add|create|make|new|register)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:customer|client)\b/i;

function parsePaymentMethod(text: string): PaymentMethod {
  if (/\bcash\b/i.test(text)) return "CASH";
  if (/\b(?:bank|neft|imps|rtgs|transfer|wire)\b/i.test(text)) return "BANK_TRANSFER";
  if (/\bupi\b/i.test(text)) return "UPI";
  return "UPI";
}

function inferBillCategory(title: string): BillCategory {
  const lower = title.toLowerCase();
  if (/\b(rent|lease|office\s+space)\b/.test(lower)) return "Rent";
  if (/\b(salary|salaries|payroll|wages|stipend)\b/.test(lower)) return "Salaries";
  if (/\b(software|saas|hosting|cloud|aws|vercel|adobe|figma|github|domain|subscription)\b/.test(lower)) {
    return "Software";
  }
  if (/\b(electric|electricity|power|water|internet|wifi|broadband|utility|utilities|phone)\b/.test(lower)) {
    return "Utilities";
  }
  if (/\b(supplier|vendor|print|paper|material|inventory)\b/.test(lower)) return "Suppliers";
  if (/\b(marketing|ads|adwords|meta|campaign|promo|sponsor)\b/.test(lower)) return "Marketing";
  return "Other";
}

function parseAmountPaise(text: string, allowMissing: boolean): { amountPaise?: number; error?: string } {
  const withoutInvAndDates = text
    .replace(INVOICE_NUMBER_RE, " ")
    .replace(DUE_DATE_CLAUSE_RE, " ");

  if (
    /(?:rs\.?\s*|₹\s*)?-\s*\d/i.test(withoutInvAndDates) ||
    /\d[\d,]*\.\d{3,}/.test(withoutInvAndDates)
  ) {
    return { error: "The amount must be more than 0 and use no more than 2 decimal places" };
  }

  const match = AMOUNT_RE.exec(withoutInvAndDates);
  if (!match) {
    return allowMissing ? {} : { error: "Tell me the amount, for example 5000" };
  }

  const rupees = parseFloat(match[1].replace(/,/g, ""));
  if (!(rupees > 0 && rupees <= 10_000_000)) {
    return { error: "The amount must be more than 0 and no more than 1,00,00,000 rupees" };
  }
  return { amountPaise: Math.round(rupees * 100) };
}

function cleanLabel(raw: string, maxLength: number): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\s.,;:!?'"\-]+|[\s.,;:!?'"\-]+$/g, "")
    .slice(0, maxLength)
    .replace(/[\s.,;:!?'"\-]+$/, "")
    .trim();
}

/**
 * True when the message is an explicit non-invoice-creation workspace action
 * (issuing an invoice, recording a payment, adding/paying a bill, or adding a customer).
 */
export function isWorkspaceActionText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || isInvoiceCommandText(trimmed)) return false;
  if (/\b(?:reminder|follow[- ]?up|what[- ]?if|delay)\b/i.test(trimmed)) return false;
  if (QUESTION_START_RE.test(trimmed)) return false;

  return (
    ISSUE_INVOICE_RE.test(trimmed) ||
    RECORD_PAYMENT_RE.test(trimmed) ||
    PAY_BILL_RE.test(trimmed) ||
    CREATE_BILL_RE.test(trimmed) ||
    CREATE_CUSTOMER_RE.test(trimmed)
  );
}

export function parseWorkspaceAction(text: string): ParsedWorkspaceAction {
  const trimmed = text.trim();
  if (!isWorkspaceActionText(trimmed)) {
    return { kind: "error", message: "I could not recognize that workspace command." };
  }

  if (ISSUE_INVOICE_RE.test(trimmed)) {
    const invoiceNumber = INVOICE_NUMBER_RE.exec(trimmed)?.[1]?.toUpperCase();
    return { kind: "issue_invoice", ...(invoiceNumber ? { invoiceNumber } : {}) };
  }

  if (RECORD_PAYMENT_RE.test(trimmed)) {
    const invoiceNumber = INVOICE_NUMBER_RE.exec(trimmed)?.[1]?.toUpperCase();
    const amount = parseAmountPaise(trimmed, true);
    if (amount.error) return { kind: "error", message: amount.error };
    return {
      kind: "record_payment",
      ...(invoiceNumber ? { invoiceNumber } : {}),
      ...(amount.amountPaise !== undefined ? { amountPaise: amount.amountPaise } : {}),
      method: parsePaymentMethod(trimmed),
    };
  }

  if (PAY_BILL_RE.test(trimmed)) {
    const billQuery = cleanLabel(
      trimmed
        .replace(/^(?:please\s+)?(?:pay|mark)\s+(?:the\s+)?(?:bill|expense)\s*/i, "")
        .replace(/\b(?:as\s+)?paid\b/gi, "")
        .replace(/^(?:for|of)\s+/i, ""),
      120,
    );
    if (!billQuery) {
      return { kind: "error", message: "Tell me which bill to mark paid, for example: pay bill Studio rent" };
    }
    return { kind: "pay_bill", billQuery };
  }

  if (CREATE_BILL_RE.test(trimmed)) {
    const dueMatch = DUE_DATE_CLAUSE_RE.exec(trimmed);
    const dueDate = dueMatch?.[1];
    if (dueDate !== undefined && !isValidISODate(dueDate)) {
      return { kind: "error", message: "Due date must be a real date in YYYY-MM-DD format" };
    }
    const amount = parseAmountPaise(trimmed, false);
    if (amount.error || amount.amountPaise === undefined) {
      return { kind: "error", message: amount.error ?? "Tell me the bill amount, for example 12000" };
    }
    const recurrence: BillRecurrence = /\b(?:monthly|every\s+month|recurring)\b/i.test(trimmed)
      ? "MONTHLY"
      : "NONE";

    const stripped = trimmed
      .replace(DUE_DATE_CLAUSE_RE, " ")
      .replace(CREATE_BILL_RE, " ")
      .replace(/\b(?:monthly|recurring|every\s+month)\b/gi, " ")
      .replace(AMOUNT_RE, " ")
      .replace(/^\s*(?:(?:of|for|on|to)\s+)+/i, " ")
      .replace(/\s+(?:of|for|on|to)\s*$/i, " ");

    const title = cleanLabel(stripped.replace(/^(?:(?:of|for|on|to)\s+)+/i, ""), 120);
    if (!title) {
      return { kind: "error", message: "Tell me the bill title, for example: add bill 12000 for Studio rent" };
    }

    return {
      kind: "create_bill",
      title,
      category: inferBillCategory(title),
      amountPaise: amount.amountPaise,
      ...(dueDate ? { dueDate } : {}),
      recurrence,
    };
  }

  // CREATE_CUSTOMER_RE
  const email = EMAIL_RE.exec(trimmed)?.[1];
  const phone = PHONE_RE.exec(trimmed)?.[1]?.replace(/\s+/g, " ").trim();
  const nameRaw = trimmed
    .replace(CREATE_CUSTOMER_RE, " ")
    .replace(EMAIL_RE, " ")
    .replace(PHONE_RE, " ")
    .replace(/\b(?:with\s+)?(?:email|e-mail|phone|mobile|tel)\s*:?\s*/gi, " ")
    .replace(/^\s*(?:named|called|for)\s+/i, " ");
  const name = cleanLabel(nameRaw, 120);
  if (!name) {
    return { kind: "error", message: "Tell me the customer name, for example: add customer Acme Design" };
  }
  return {
    kind: "create_customer",
    name,
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
  };
}
