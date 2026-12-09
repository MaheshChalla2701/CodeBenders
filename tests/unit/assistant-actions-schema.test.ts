import { describe, expect, it } from "vitest";
import {
  assistantConfirmSchema,
  assistantPrepareSchema,
  assistantWorkspaceConfirmSchema,
} from "@/lib/schemas/assistant-actions";

describe("assistantPrepareSchema", () => {
  it("trims a valid command", () => {
    expect(assistantPrepareSchema.parse({ message: "  invoice 5000 for ABC  " })).toEqual({
      message: "invoice 5000 for ABC",
    });
  });

  it("rejects empty and oversized commands", () => {
    expect(assistantPrepareSchema.safeParse({ message: "  " }).success).toBe(false);
    expect(assistantPrepareSchema.safeParse({ message: "x".repeat(301) }).success).toBe(false);
  });
});

describe("assistantConfirmSchema", () => {
  it("accepts one existing customer and a real due date", () => {
    expect(
      assistantConfirmSchema.safeParse({
        customerId: "customer-1",
        amountRupees: 5000.75,
        dueDate: "2026-12-20",
      }).success,
    ).toBe(true);
  });

  it("accepts one new customer name", () => {
    expect(
      assistantConfirmSchema.safeParse({
        newCustomerName: "New Client",
        amountRupees: 1,
      }).success,
    ).toBe(true);
  });

  it.each([
    ["neither customer field", { amountRupees: 5000 }],
    [
      "both customer fields",
      { customerId: "customer-1", newCustomerName: "New Client", amountRupees: 5000 },
    ],
    ["zero amount", { customerId: "customer-1", amountRupees: 0 }],
    ["negative amount", { customerId: "customer-1", amountRupees: -1 }],
    ["oversized amount", { customerId: "customer-1", amountRupees: 10_000_001 }],
    [
      "impossible due date",
      { customerId: "customer-1", amountRupees: 5000, dueDate: "2026-02-30" },
    ],
  ])("rejects %s", (_label, input) => {
    expect(assistantConfirmSchema.safeParse(input).success).toBe(false);
  });
});

describe("assistantWorkspaceConfirmSchema", () => {
  it("accepts valid issue, payment, bill, pay_bill, and customer payloads", () => {
    expect(
      assistantWorkspaceConfirmSchema.safeParse({
        action: "issue_invoice",
        invoiceId: "inv-1",
      }).success,
    ).toBe(true);
    expect(
      assistantWorkspaceConfirmSchema.safeParse({
        action: "record_payment",
        invoiceId: "inv-1",
        amountRupees: 2500,
        method: "UPI",
        paymentDate: "2026-12-09",
      }).success,
    ).toBe(true);
    expect(
      assistantWorkspaceConfirmSchema.safeParse({
        action: "create_bill",
        title: "Studio Rent",
        category: "Rent",
        amountRupees: 15000,
        firstDueDate: "2026-12-20",
        recurrence: "MONTHLY",
      }).success,
    ).toBe(true);
    expect(
      assistantWorkspaceConfirmSchema.safeParse({
        action: "pay_bill",
        billId: "bill-1",
        dueDate: "2026-12-10",
      }).success,
    ).toBe(true);
    expect(
      assistantWorkspaceConfirmSchema.safeParse({
        action: "create_customer",
        name: "Acme Design",
        email: "team@acme.in",
      }).success,
    ).toBe(true);
  });

  it("rejects invalid workspace action payloads", () => {
    expect(
      assistantWorkspaceConfirmSchema.safeParse({
        action: "record_payment",
        invoiceId: "inv-1",
        amountRupees: 0,
        method: "UPI",
      }).success,
    ).toBe(false);
    expect(
      assistantWorkspaceConfirmSchema.safeParse({
        action: "create_bill",
        title: "Hosting",
        category: "Software",
        amountRupees: 800,
        firstDueDate: "2026-02-30",
        recurrence: "NONE",
      }).success,
    ).toBe(false);
  });
});
