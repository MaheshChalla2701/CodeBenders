"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  Bot,
  FilePlus2,
  MessageSquarePlus,
  ShieldCheck,
  Sparkles,
  UserRound,
  WifiOff,
} from "lucide-react";
import type { AssistantStatus } from "@/lib/services/assistant";
import type { WorkspaceActionCard, WorkspaceActionOption } from "@/lib/services/assistant-actions";
import { parsePendingInvoiceReply } from "@/lib/assistant/invoice-command";
import { isWorkspaceActionText } from "@/lib/assistant/workspace-actions";
import type { AssistantAgent, AssistantRoute } from "@/lib/assistant/router";
import {
  appendAssistantEntry,
  clearAssistantChat,
  getAssistantChatSnapshot,
  hydrateAssistantChat,
  nextAssistantMessageId,
  setAssistantFailedMessage,
  setAssistantPending,
  updateAssistantMessages,
  useAssistantChat,
  type ChatMessage,
} from "@/components/assistant/assistant-chat-store";
import {
  FALLBACK_ERROR,
  InvoiceMessageBody,
  invoiceChoiceReply,
  invoiceReply,
  isInvoiceCommand,
  prepareInvoiceCommand,
  saveInvoice,
  type CustomerOption,
  type InvoiceMessage,
} from "@/components/assistant/invoice-command-chat";
import {
  WorkspaceActionMessageBody,
  confirmWorkspaceActionRequest,
  prepareWorkspaceActionRequest,
  workspaceActionReply,
  type WorkspaceActionMessage,
} from "@/components/assistant/workspace-action-chat";

type QueryResult = { answer: string; factsUsed: string[]; agent: AssistantAgent };
type ApiResponse<T> = {
  success?: boolean;
  data?: T;
  error?: { message?: string };
};

const SUGGESTIONS: Array<{ label: string; prompt: string; action?: boolean }> = [
  { label: "Check money owed", prompt: "How much money do customers owe me?" },
  { label: "Review overdue invoices", prompt: "Which invoices are overdue?" },
  {
    label: "Check the next 30 days",
    prompt: "Will I have enough cash for bills in the next 30 days?",
  },
  { label: "Create an invoice draft", prompt: "Create an invoice of 5000 for a customer", action: true },
  { label: "Issue a draft invoice", prompt: "Issue draft invoice", action: true },
  { label: "Record a payment", prompt: "Record payment", action: true },
];
const MAX_HISTORY_ENTRIES = 10;
const MAX_HISTORY_CONTENT = 2000;
const AGENT_LABELS: Record<AssistantAgent, string> = {
  invoice: "Invoice agent",
  forecast: "Forecast agent",
  receivables: "Receivables agent",
  bills: "Bills agent",
  reminder: "Reminder agent",
  direct: "Direct AI",
};

function assistantUnavailableMessage(status: AssistantStatus): string {
  if (!status.configured) {
    return "Online AI answers are not configured yet. I can still help create an invoice draft—try “Create an invoice of 5000 for Acme”.";
  }
  return "Online AI answers are off. Enable them from the privacy notice above, then retry this message. Local invoice commands still work without online AI.";
}

function localConversationReply(text: string): string | null {
  const normalized = text.toLocaleLowerCase("en-IN").replace(/[!,.?]+$/g, "").trim();
  if (["hi", "hello", "hey", "good morning", "good afternoon", "good evening"].includes(normalized)) {
    return "Hi! I’m CashPilot. I can explain your cash flow, find overdue invoices, review upcoming bills, or prepare an invoice draft. What would you like to check?";
  }
  if (["thanks", "thank you", "thankyou", "thx"].includes(normalized)) {
    return "You’re welcome. Ask me whenever you want to check your finances or prepare another invoice draft.";
  }
  return null;
}

function cleanAssistantFormatting(content: string): string {
  return content
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .trim();
}

export function AssistantPanel({ initialStatus }: { initialStatus: AssistantStatus }) {
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const { messages, pending, failedMessage } = useAssistantChat();
  const [input, setInput] = useState("");
  const [consentPending, setConsentPending] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    hydrateAssistantChat();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, pending]);

  function appendAssistantMessage(
    content: string,
    options: Pick<ChatMessage, "factsUsed" | "agent" | "tone"> = {},
  ) {
    const message: ChatMessage = {
      kind: "chat",
      id: nextAssistantMessageId(),
      role: "assistant",
      content,
      ...options,
    };
    appendAssistantEntry(message);
  }

  function appendInvoiceText(text: string, link?: InvoiceMessage["link"]) {
    const id = nextAssistantMessageId();
    appendAssistantEntry({ kind: "invoice", message: { id, text, link } });
  }

  function resolveInvoice(id: string) {
    updateAssistantMessages((current) =>
      current.map((entry) =>
        entry.kind === "invoice" && entry.message.id === id
          ? { ...entry, message: { ...entry.message, resolved: true } }
          : entry,
      ),
    );
  }

  function resolveAction(id: string) {
    updateAssistantMessages((current) =>
      current.map((entry) =>
        entry.kind === "action" && entry.message.id === id
          ? { ...entry, message: { ...entry.message, resolved: true } }
          : entry,
      ),
    );
  }

  function findActiveAction(): WorkspaceActionMessage | null {
    const currentMessages = getAssistantChatSnapshot().messages;
    for (let index = currentMessages.length - 1; index >= 0; index -= 1) {
      const entry = currentMessages[index];
      if (
        entry.kind === "action" &&
        !entry.message.resolved &&
        (entry.message.card || (entry.message.options && entry.message.options.length > 0))
      ) {
        return entry.message;
      }
    }
    return null;
  }

  function updateActionCard(id: string, card: WorkspaceActionCard) {
    updateAssistantMessages((current) =>
      current.map((entry) =>
        entry.kind === "action" && entry.message.id === id
          ? { ...entry, message: { ...entry.message, card } }
          : entry,
      ),
    );
  }

  function chooseActionOption(message: WorkspaceActionMessage, option: WorkspaceActionOption) {
    resolveAction(message.id);
    const replyId = nextAssistantMessageId();
    appendAssistantEntry({
      kind: "action",
      message: { id: replyId, text: "", card: option.card },
    });
  }

  function cancelWorkspaceAction(message: WorkspaceActionMessage) {
    resolveAction(message.id);
    appendInvoiceText("Cancelled. Nothing was saved.");
  }

  async function confirmWorkspaceAction(message: WorkspaceActionMessage) {
    if (!message.card) return;
    setAssistantPending(true);
    setAssistantFailedMessage(null);
    try {
      const result = await confirmWorkspaceActionRequest(message.card);
      resolveAction(message.id);
      appendInvoiceText(result.message, result.link);
      router.refresh();
    } catch (error) {
      appendAssistantMessage(error instanceof Error ? error.message : FALLBACK_ERROR, {
        tone: "error",
      });
    } finally {
      setAssistantPending(false);
    }
  }

  async function handlePendingActionReply(
    message: WorkspaceActionMessage,
    text: string,
  ): Promise<boolean> {
    const reply = parsePendingInvoiceReply(text);
    if (reply.kind === "cancel") {
      cancelWorkspaceAction(message);
      return true;
    }
    if (reply.kind === "confirm") {
      if (!message.card) {
        appendInvoiceText("Choose one of the options above before I save.");
      } else {
        await confirmWorkspaceAction(message);
      }
      return true;
    }
    return false;
  }

  function findActiveInvoice(): InvoiceMessage | null {
    const currentMessages = getAssistantChatSnapshot().messages;
    for (let index = currentMessages.length - 1; index >= 0; index -= 1) {
      const entry = currentMessages[index];
      if (entry.kind === "invoice" && entry.message.card && !entry.message.resolved) {
        return entry.message;
      }
    }
    return null;
  }

  function updateInvoiceDueDate(id: string, dueDate: string) {
    updateAssistantMessages((current) =>
      current.map((entry) =>
        entry.kind === "invoice" && entry.message.id === id && entry.message.card
          ? {
              ...entry,
              message: {
                ...entry.message,
                card: {
                  ...entry.message.card,
                  dueDate,
                  dueDateIsDefault: false,
                },
              },
            }
          : entry,
      ),
    );
  }

  async function handlePendingInvoiceReply(
    message: InvoiceMessage,
    text: string,
  ): Promise<boolean> {
    const card = message.card;
    if (!card) return false;

    const reply = parsePendingInvoiceReply(text);
    switch (reply.kind) {
      case "cancel":
        cancelInvoice(message);
        return true;
      case "confirm":
        if (card.kind === "choose") {
          appendInvoiceText("Choose a customer before I save the invoice draft.");
        } else {
          await saveInvoiceDraft(message);
        }
        return true;
      case "due-date-required":
        appendInvoiceText(
          `Every CashPilot invoice needs a due date for reminders and cash forecasts. I used ${card.dueDate}${
            card.dueDateIsDefault ? " (the default 14-day payment term)" : ""
          }. Type “due YYYY-MM-DD” to choose another date, or cancel the draft.`,
        );
        return true;
      case "invalid-due-date":
        appendInvoiceText(
          `Tell me the due date as a real date in YYYY-MM-DD format, for example “due ${card.dueDate}”.`,
        );
        return true;
      case "set-due-date":
        if (reply.dueDate < card.issueDate) {
          appendInvoiceText(
            `The due date cannot be before the issue date (${card.issueDate}). Choose ${card.issueDate} or a later date.`,
          );
          return true;
        }
        updateInvoiceDueDate(message.id, reply.dueDate);
        appendInvoiceText(
          `Due date updated to ${reply.dueDate}. Review the invoice above, then confirm or cancel.`,
        );
        return true;
      case "none":
        return false;
    }
  }

  function getHistory() {
    return getAssistantChatSnapshot()
      .messages.filter(
        (entry): entry is ChatMessage =>
          entry.kind === "chat" && entry.tone !== "error",
      )
      .slice(-MAX_HISTORY_ENTRIES)
      .map((entry) => ({
        role: entry.role,
        content: entry.content.slice(0, MAX_HISTORY_CONTENT),
      }));
  }

  async function askQuestion(text: string) {
    const response = await fetch("/api/assistant/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, history: getHistory() }),
    });
    let json: ApiResponse<QueryResult> | null = null;
    try {
      json = (await response.json()) as ApiResponse<QueryResult>;
    } catch {
      json = null;
    }
    if (!response.ok || !json?.data) {
      throw new Error(
        json?.error?.message ??
          (response.ok
            ? "I received an unreadable response. Please try again."
            : `I could not answer right now (HTTP ${response.status}). Please try again.`),
      );
    }
    appendAssistantMessage(json.data.answer, {
      factsUsed: json.data.factsUsed,
      agent: json.data.agent,
    });
  }

  async function selectAgent(text: string): Promise<AssistantRoute> {
    const response = await fetch("/api/assistant/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text }),
    });
    const json = (await response.json().catch(() => null)) as ApiResponse<AssistantRoute> | null;
    if (!response.ok || !json?.data) {
      throw new Error(json?.error?.message ?? "I could not route that message. Please try again.");
    }
    return json.data;
  }

  async function sendMessage(textValue = input, appendUser = true) {
    const text = textValue.trim();
    if (getAssistantChatSnapshot().pending || !text) return;

    if (text.length > 1000) {
      appendAssistantMessage("Keep your message to 1,000 characters or fewer.", {
        tone: "error",
      });
      return;
    }

    if (appendUser) {
      const userMessage: ChatMessage = {
        kind: "chat",
        id: nextAssistantMessageId(),
        role: "user",
        content: text,
      };
      appendAssistantEntry(userMessage);
    }
    setInput("");
    setAssistantFailedMessage(null);
    setAssistantPending(true);

    try {
      const activeInvoice = findActiveInvoice();
      if (activeInvoice && (await handlePendingInvoiceReply(activeInvoice, text))) {
        return;
      }

      const activeAction = findActiveAction();
      if (activeAction && (await handlePendingActionReply(activeAction, text))) {
        return;
      }

      const localReply = localConversationReply(text);
      if (localReply) {
        appendAssistantMessage(localReply);
        return;
      }

      if (isWorkspaceActionText(text)) {
        const prepared = await prepareWorkspaceActionRequest(text);
        if (prepared.status === "error") {
          appendAssistantMessage(prepared.message, { tone: "error" });
        } else {
          if (activeInvoice) resolveInvoice(activeInvoice.id);
          if (activeAction) resolveAction(activeAction.id);
          const replyId = nextAssistantMessageId();
          appendAssistantEntry({
            kind: "action",
            message: workspaceActionReply(replyId, prepared),
          });
        }
        return;
      }

      const route = await selectAgent(text);
      if (route.agent === "invoice") {
        const prepared = await prepareInvoiceCommand(text);
        if (isInvoiceCommand(prepared)) {
          if (activeInvoice) resolveInvoice(activeInvoice.id);
          if (activeAction) resolveAction(activeAction.id);
          const replyId = nextAssistantMessageId();
          appendAssistantEntry({ kind: "invoice", message: invoiceReply(replyId, prepared) });
        } else {
          appendAssistantMessage(prepared.message, { agent: "invoice", tone: "error" });
        }
        return;
      }

      if (activeInvoice) {
        resolveInvoice(activeInvoice.id);
        appendInvoiceText("Closed the unfinished invoice proposal. Nothing was saved.");
      }
      if (activeAction) {
        resolveAction(activeAction.id);
        appendInvoiceText("Closed the unfinished action. Nothing was saved.");
      }

      if (!status.available) {
        appendAssistantMessage(assistantUnavailableMessage(status), { tone: "error" });
        if (status.configured) setAssistantFailedMessage(text);
        return;
      }

      if (text.length < 3) {
        appendAssistantMessage("Please ask a question using at least 3 characters.", {
          tone: "error",
        });
        return;
      }

      await askQuestion(text);
    } catch (error) {
      appendAssistantMessage(
        error instanceof Error
          ? error.message
          : "I could not reach the assistant. Check your connection and try again.",
        { tone: "error" },
      );
      setAssistantFailedMessage(text);
    } finally {
      setAssistantPending(false);
    }
  }

  async function updateConsent(consent: boolean) {
    setConsentPending(true);
    setStatusError(null);
    try {
      const response = await fetch("/api/assistant/consent", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consent }),
      });
      const json = (await response.json()) as ApiResponse<AssistantStatus>;
      if (!response.ok || !json.data) {
        setStatusError(json.error?.message ?? "Could not update AI privacy settings.");
        return;
      }
      setStatus(json.data);
      router.refresh();
    } catch {
      setStatusError("Could not reach the app. Check your connection and try again.");
    } finally {
      setConsentPending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  }

  function startNewConversation() {
    clearAssistantChat();
    setStatusError(null);
    setInput("");
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function retryFailedMessage() {
    if (!failedMessage || pending || !status.available) return;
    updateAssistantMessages((current) => {
      const last = current.at(-1);
      return last?.kind === "chat" && last.tone === "error"
        ? current.slice(0, -1)
        : current;
    });
    void sendMessage(failedMessage, false);
  }

  function chooseCustomer(message: InvoiceMessage, option: CustomerOption) {
    if (message.card?.kind !== "choose") return;
    const { amountPaise, issueDate, dueDate, dueDateIsDefault } = message.card;
    resolveInvoice(message.id);
    const replyId = nextAssistantMessageId();
    appendAssistantEntry({
      kind: "invoice",
      message: invoiceChoiceReply(
        replyId,
        option,
        amountPaise,
        issueDate,
        dueDate,
        dueDateIsDefault,
      ),
    });
  }

  function cancelInvoice(message: InvoiceMessage) {
    resolveInvoice(message.id);
    appendInvoiceText("Cancelled. Nothing was saved.");
  }

  async function saveInvoiceDraft(message: InvoiceMessage) {
    const card = message.card;
    if (!card || card.kind === "choose") return;
    const body =
      card.kind === "new-customer"
        ? { newCustomerName: card.customerName }
        : { customerId: card.customerId };

    setAssistantPending(true);
    setAssistantFailedMessage(null);
    try {
      const data = await saveInvoice(body, card.amountPaise, card.dueDate);
      resolveInvoice(message.id);
      appendInvoiceText(
        `Saved draft invoice ${data.invoiceNumber}. It now appears under Invoices (issue it to include it in receivables and forecasts).`,
        {
          href: `/invoices/${data.invoiceId}`,
          label: "View invoice",
        },
      );
      router.refresh();
    } catch (error) {
      appendAssistantMessage(error instanceof Error ? error.message : FALLBACK_ERROR, {
        tone: "error",
      });
    } finally {
      setAssistantPending(false);
    }
  }

  return (
    <section className="flex h-full min-h-[560px] flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
      <header className="flex flex-col items-stretch gap-3 border-b border-slate-100 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-800 text-white shadow-sm">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${
                status.available ? "bg-emerald-500" : "bg-amber-400"
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-slate-950 sm:text-lg">
              CashPilot Assistant
            </h1>
            <p className="flex items-center gap-1.5 text-xs text-slate-500 sm:text-sm">
              {status.available ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  Online AI on · grounded in your records
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                  Local commands available
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          {status.available && (
            <button
              type="button"
              aria-label="Turn off online AI"
              disabled={consentPending}
              onClick={() => void updateConsent(false)}
              className="inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-xs font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-700"
            >
              <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span>
                {consentPending ? (
                  "Updating…"
                ) : (
                  <>
                    <span className="sm:hidden">AI on</span>
                    <span className="hidden sm:inline">Online AI on</span>
                  </>
                )}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={startNewConversation}
            disabled={pending}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition hover:border-slate-400 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">New chat</span>
            <span className="sm:hidden">New</span>
          </button>
        </div>
      </header>

      {status.available && statusError && (
        <p role="alert" className="mx-2 mt-2 text-xs font-medium text-red-700">{statusError}</p>
      )}

      {status.configured && (
        <div className="mx-4 mt-3 rounded-xl border border-teal-100 bg-teal-50 px-4 py-3 sm:mx-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-teal-950">
                  {status.consented ? "Online financial Q&A is on" : "Online financial Q&A is off"}
                </p>
                <p className="mt-0.5 max-w-3xl text-xs leading-5 text-teal-800">
                  Online answers send your question, recent chat, and relevant financial facts to
                  Groq. Those facts can include customer names and invoice numbers; the full
                  database, email addresses, and phone numbers are not sent.
                </p>
              </div>
            </div>
            {!status.consented && (
              <button
                type="button"
                disabled={consentPending}
                onClick={() => void updateConsent(true)}
                className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white transition hover:bg-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-700 focus:ring-offset-2 disabled:opacity-60"
              >
                {consentPending ? "Enabling…" : "Turn on online AI"}
              </button>
            )}
          </div>
          {statusError && <p role="alert" className="mt-2 text-xs text-red-700">{statusError}</p>}
        </div>
      )}

      {!status.configured && (
        <div className="mx-4 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-900 sm:mx-6">
          Online answers need <code>GROQ_API_KEY</code> and <code>GROQ_MODEL</code> in <code>.env</code>.
          Invoice commands remain available locally.
        </div>
      )}

      <div
        role="log"
        aria-live="polite"
        aria-label="Conversation with CashPilot"
        className="min-h-0 flex-1 overflow-y-auto bg-slate-50/70 px-4 py-6 sm:px-6"
      >
        {messages.length === 0 && !pending && (
          <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center py-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-800 text-white shadow-sm">
              <Bot className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-xl font-semibold text-slate-950">What can I help you with?</h2>
            <p className="mt-2 max-w-lg text-sm leading-6 text-slate-600">
              Ask about receivables, overdue invoices, bills, or your 30-day cash forecast. You can
              also create or issue invoices, record payments, add or pay bills, and add customers —
              everything saves only after you confirm.
            </p>
            <div className="mt-6 grid w-full gap-2 sm:grid-cols-2" aria-label="Suggested messages">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion.label}
                  type="button"
                  onClick={() => void sendMessage(suggestion.prompt)}
                  className="group flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-sm font-medium text-slate-700 shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow focus:outline-none focus:ring-2 focus:ring-teal-700 focus:ring-offset-2"
                >
                  {suggestion.action ? (
                    <FilePlus2 className="h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                  )}
                  {suggestion.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mx-auto max-w-3xl space-y-5">
          {messages.map((entry) => {
            if (entry.kind === "action") {
              const message = entry.message;
              return (
                <div key={message.id} className="flex items-start gap-2.5 sm:gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-800 text-white">
                    <Bot className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 max-w-[88%]">
                    <p className="mb-1 text-xs font-medium text-slate-500">CashPilot</p>
                    <div className="space-y-3 rounded-2xl rounded-tl-sm bg-white px-4 py-3 text-sm leading-6 text-slate-800 shadow-sm ring-1 ring-slate-200/80">
                      <WorkspaceActionMessageBody
                        message={message}
                        pending={pending}
                        onChoose={(option) => chooseActionOption(message, option)}
                        onUpdateCard={(card) => updateActionCard(message.id, card)}
                        onConfirm={() => void confirmWorkspaceAction(message)}
                        onCancel={() => cancelWorkspaceAction(message)}
                      />
                    </div>
                  </div>
                </div>
              );
            }

            if (entry.kind === "invoice") {
              const message = entry.message;
              return (
                <div key={message.id} className="flex items-start gap-2.5 sm:gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-800 text-white">
                    <Bot className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 max-w-[88%]">
                    <p className="mb-1 text-xs font-medium text-slate-500">CashPilot</p>
                    <div className="space-y-3 rounded-2xl rounded-tl-sm bg-white px-4 py-3 text-sm leading-6 text-slate-800 shadow-sm ring-1 ring-slate-200/80">
                      <InvoiceMessageBody
                        message={message}
                        pending={pending}
                        onChoose={(option) => chooseCustomer(message, option)}
                        onSave={() => void saveInvoiceDraft(message)}
                        onCancel={() => cancelInvoice(message)}
                      />
                    </div>
                  </div>
                </div>
              );
            }

            if (entry.role === "user") {
              return (
                <div key={entry.id} className="flex items-start justify-end gap-2.5 sm:gap-3">
                  <div className="min-w-0 max-w-[88%] text-right">
                    <p className="mb-1 text-xs font-medium text-slate-500">You</p>
                    <div className="whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-teal-800 px-4 py-2.5 text-left text-sm leading-6 text-white shadow-sm">
                      {entry.content}
                    </div>
                  </div>
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600">
                    <UserRound className="h-4 w-4" aria-hidden="true" />
                  </div>
                </div>
              );
            }

            return (
              <div key={entry.id} className="flex items-start gap-2.5 sm:gap-3">
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    entry.tone === "error"
                      ? "bg-red-100 text-red-700"
                      : "bg-teal-800 text-white"
                  }`}
                >
                  <Bot className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 max-w-[88%]">
                  <p className="mb-1 flex items-center gap-2 text-xs font-medium text-slate-500">
                    <span>CashPilot</span>
                    {entry.agent && (
                      <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        {AGENT_LABELS[entry.agent]}
                      </span>
                    )}
                  </p>
                  <div
                    className={`rounded-2xl rounded-tl-sm px-4 py-3 text-sm leading-6 ${
                      entry.tone === "error"
                        ? "bg-red-50 text-red-900 ring-1 ring-red-200"
                        : "bg-white text-slate-800 shadow-sm ring-1 ring-slate-200/80"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{cleanAssistantFormatting(entry.content)}</p>
                    {entry.factsUsed && entry.factsUsed.length > 0 && (
                      <details className="mt-3 border-t border-slate-200 pt-2 text-xs text-slate-500">
                        <summary className="cursor-pointer font-medium text-slate-600">Sources used</summary>
                        <p className="mt-1.5 leading-5">
                          {entry.factsUsed.join(" · ")}. No records were changed.
                        </p>
                      </details>
                    )}
                    {entry.tone === "error" && failedMessage && status.available && (
                      <button
                        type="button"
                        onClick={retryFailedMessage}
                        disabled={pending}
                        className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-700 disabled:opacity-50"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {pending && (
            <div className="flex items-start gap-2.5 sm:gap-3" aria-label="CashPilot is thinking">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-800 text-white">
                <Bot className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-slate-500">CashPilot</p>
                <div className="flex h-11 items-center gap-1 rounded-2xl rounded-tl-sm bg-white px-4 shadow-sm ring-1 ring-slate-200/80">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:300ms]" />
                  <span className="sr-only">Checking your records…</span>
                </div>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="border-t border-slate-100 bg-white px-4 pb-4 pt-4 sm:px-6">
        <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
          <label htmlFor="assistant-question" className="sr-only">Message CashPilot</label>
          <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm transition focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-100">
            <textarea
              ref={inputRef}
              id="assistant-question"
              rows={1}
              maxLength={1000}
              value={input}
              disabled={pending}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about your cash flow or create an invoice…"
              className="max-h-32 min-h-10 min-w-0 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400 disabled:opacity-60"
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={pending || !input.trim()}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-800 text-white transition hover:bg-teal-900 focus:outline-none focus:ring-2 focus:ring-teal-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <ArrowUp className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-2 text-center text-[11px] leading-4 text-slate-500">
            Enter to send · Shift+Enter for a new line · Records change only after confirmation
          </p>
        </form>
      </div>
    </section>
  );
}
