import { z } from "zod";
import { isValidISODate } from "@/lib/financial/dates";
import { BILL_CATEGORIES, BILL_RECURRENCES } from "@/lib/schemas/bills";
import { PAYMENT_METHODS } from "@/lib/schemas/invoices";

// Request bodies for the assistant action-command routes.

export const assistantPrepareSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Type a command, for example: add invoice of 5000 in ABC")
    .max(300, "Commands must be 300 characters or fewer"),
});

export type AssistantPrepareInput = z.infer<typeof assistantPrepareSchema>;

export const assistantConfirmSchema = z
  .object({
    customerId: z.string().trim().min(1, "Customer is required").optional(),
    newCustomerName: z
      .string()
      .trim()
      .min(1, "Customer name is required")
      .max(120, "Customer name must be 120 characters or fewer")
      .optional(),
    amountRupees: z
      .number({ invalid_type_error: "Amount must be a number" })
      .finite("Amount must be a number")
      .gt(0, "Amount must be greater than zero")
      .lte(10000000, "Amount is too large"),
    dueDate: z
      .string()
      .trim()
      .refine(isValidISODate, "Due date must be a real date in YYYY-MM-DD format")
      .optional(),
  })
  .refine((value) => (value.customerId !== undefined) !== (value.newCustomerName !== undefined), {
    message: "Provide exactly one of customerId or newCustomerName",
    path: ["customerId"],
  });

export type AssistantConfirmInput = z.infer<typeof assistantConfirmSchema>;

const isoDate = (label: string) =>
  z.string().trim().refine(isValidISODate, `${label} must be a real date in YYYY-MM-DD format`);

const positiveRupees = z
  .number({ invalid_type_error: "Amount must be a number" })
  .finite("Amount must be a number")
  .gt(0, "Amount must be greater than zero")
  .lte(10000000, "Amount is too large");

export const assistantWorkspaceConfirmSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("issue_invoice"),
    invoiceId: z.string().trim().min(1, "Invoice is required"),
  }),
  z.object({
    action: z.literal("record_payment"),
    invoiceId: z.string().trim().min(1, "Invoice is required"),
    amountRupees: positiveRupees,
    method: z.enum(PAYMENT_METHODS),
    paymentDate: isoDate("Payment date").optional(),
    referenceNumber: z.string().trim().max(100, "Reference must be 100 characters or fewer").optional(),
  }),
  z.object({
    action: z.literal("create_bill"),
    title: z.string().trim().min(1, "Bill title is required").max(120, "Bill title must be 120 characters or fewer"),
    category: z.enum(BILL_CATEGORIES),
    amountRupees: positiveRupees,
    firstDueDate: isoDate("Due date"),
    recurrence: z.enum(BILL_RECURRENCES),
  }),
  z.object({
    action: z.literal("pay_bill"),
    billId: z.string().trim().min(1, "Bill is required"),
    dueDate: isoDate("Due date"),
  }),
  z.object({
    action: z.literal("create_customer"),
    name: z.string().trim().min(1, "Customer name is required").max(120, "Customer name must be 120 characters or fewer"),
    companyName: z.string().trim().max(120).optional(),
    email: z.string().trim().email("Enter a valid email address").max(254).optional(),
    phone: z.string().trim().max(30).optional(),
  }),
]);

export type AssistantWorkspaceConfirmInput = z.infer<typeof assistantWorkspaceConfirmSchema>;
