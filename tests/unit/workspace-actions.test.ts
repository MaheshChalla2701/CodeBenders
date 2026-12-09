import { describe, expect, it } from "vitest";
import {
  isWorkspaceActionText,
  parseWorkspaceAction,
} from "@/lib/assistant/workspace-actions";

describe("workspace action parser", () => {
  it("does not hijack questions, reminders, or invoice creation commands", () => {
    for (const text of [
      "Which invoices are overdue?",
      "How much money do customers owe me?",
      "Which bills are due this month?",
      "Will I have enough cash for bills in the next 30 days?",
      "Draft a reminder for INV-0017",
      "What-if INV-0017 is paid 15 days late?",
      "Create an invoice of 5000 for Aurora Brands",
      "What does cash flow mean?",
    ]) {
      expect(isWorkspaceActionText(text)).toBe(false);
    }
  });

  it("parses issue-invoice commands", () => {
    expect(parseWorkspaceAction("Issue invoice INV-0018")).toEqual({
      kind: "issue_invoice",
      invoiceNumber: "INV-0018",
    });
    expect(parseWorkspaceAction("Issue draft invoice")).toEqual({
      kind: "issue_invoice",
    });
  });

  it("parses record-payment commands with amount and method", () => {
    expect(parseWorkspaceAction("Record payment of 5000 for INV-0017 via bank transfer")).toEqual({
      kind: "record_payment",
      invoiceNumber: "INV-0017",
      amountPaise: 500_000,
      method: "BANK_TRANSFER",
    });
    expect(parseWorkspaceAction("Mark invoice INV-0017 as paid")).toEqual({
      kind: "record_payment",
      invoiceNumber: "INV-0017",
      method: "UPI",
    });
  });

  it("parses create-bill commands with inferred category, due date, and recurrence", () => {
    expect(
      parseWorkspaceAction("Add monthly bill of 12000 for Studio Rent due 2026-12-20"),
    ).toEqual({
      kind: "create_bill",
      title: "Studio Rent",
      category: "Rent",
      amountPaise: 1_200_000,
      dueDate: "2026-12-20",
      recurrence: "MONTHLY",
    });
    expect(parseWorkspaceAction("add bill 800 for Hosting")).toEqual({
      kind: "create_bill",
      title: "Hosting",
      category: "Software",
      amountPaise: 80_000,
      recurrence: "NONE",
    });
  });

  it("parses pay-bill and create-customer commands", () => {
    expect(parseWorkspaceAction("Pay bill Studio Rent")).toEqual({
      kind: "pay_bill",
      billQuery: "Studio Rent",
    });
    expect(
      parseWorkspaceAction("Add customer Priya Sharma email priya@acme.in phone +91 9876543210"),
    ).toEqual({
      kind: "create_customer",
      name: "Priya Sharma",
      email: "priya@acme.in",
      phone: "+91 9876543210",
    });
  });
});
