"use client";

import { useSyncExternalStore } from "react";
import type { AssistantAgent } from "@/lib/assistant/router";
import type { InvoiceMessage } from "@/components/assistant/invoice-command-chat";
import type { WorkspaceActionMessage } from "@/components/assistant/workspace-action-chat";

export type ChatMessage = {
  kind: "chat";
  id: string;
  role: "user" | "assistant";
  content: string;
  factsUsed?: string[];
  agent?: AssistantAgent;
  tone?: "default" | "error";
};

export type InvoiceEntry = { kind: "invoice"; message: InvoiceMessage };
export type WorkspaceActionEntry = { kind: "action"; message: WorkspaceActionMessage };
export type Entry = ChatMessage | InvoiceEntry | WorkspaceActionEntry;

export type AssistantChatSnapshot = {
  messages: Entry[];
  pending: boolean;
  failedMessage: string | null;
};

export const ASSISTANT_CHAT_STORAGE_KEY = "cashpilot.assistant.chat.v1";
const MAX_PERSISTED_MESSAGES = 60;

const SERVER_SNAPSHOT: AssistantChatSnapshot = {
  messages: [],
  pending: false,
  failedMessage: null,
};

let snapshot: AssistantChatSnapshot = SERVER_SNAPSHOT;
let hydrated = false;
let storageListenerAttached = false;
let idCounter = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function isValidEntry(value: unknown): value is Entry {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.kind === "chat") {
    return (
      typeof candidate.id === "string" &&
      (candidate.role === "user" || candidate.role === "assistant") &&
      typeof candidate.content === "string"
    );
  }
  if (candidate.kind === "invoice" || candidate.kind === "action") {
    const message = candidate.message as Record<string, unknown> | undefined;
    return Boolean(
      message &&
        typeof message === "object" &&
        typeof message.id === "string" &&
        typeof message.text === "string",
    );
  }
  return false;
}

function entryIdNumber(entry: Entry): number {
  const id = entry.kind === "chat" ? entry.id : entry.message.id;
  const match = /^msg-(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

function syncIdCounter(entries: ReadonlyArray<Entry>) {
  for (const entry of entries) {
    const numeric = entryIdNumber(entry);
    if (numeric > idCounter) idCounter = numeric;
  }
}

function readStoredState(): Pick<AssistantChatSnapshot, "messages" | "failedMessage"> {
  if (typeof window === "undefined") {
    return { messages: [], failedMessage: null };
  }
  try {
    const raw = window.localStorage.getItem(ASSISTANT_CHAT_STORAGE_KEY);
    if (!raw) return { messages: [], failedMessage: null };
    const parsed = JSON.parse(raw) as {
      messages?: unknown;
      failedMessage?: unknown;
    } | null;
    if (!parsed || typeof parsed !== "object") {
      return { messages: [], failedMessage: null };
    }
    const messages = Array.isArray(parsed.messages)
      ? parsed.messages.filter(isValidEntry).slice(-MAX_PERSISTED_MESSAGES)
      : [];
    const failedMessage =
      typeof parsed.failedMessage === "string" ? parsed.failedMessage : null;
    return { messages, failedMessage };
  } catch {
    return { messages: [], failedMessage: null };
  }
}

function persistState(next: AssistantChatSnapshot) {
  if (typeof window === "undefined" || !hydrated) return;
  try {
    if (next.messages.length === 0 && next.failedMessage === null) {
      window.localStorage.removeItem(ASSISTANT_CHAT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(
      ASSISTANT_CHAT_STORAGE_KEY,
      JSON.stringify({
        messages: next.messages.slice(-MAX_PERSISTED_MESSAGES),
        failedMessage: next.failedMessage,
      }),
    );
  } catch {
    // Ignore storage quota / privacy mode errors; in-memory state still works.
  }
}

function setSnapshot(next: AssistantChatSnapshot, shouldPersist = true) {
  snapshot = next;
  syncIdCounter(next.messages);
  if (shouldPersist) persistState(next);
  emit();
}

export function hydrateAssistantChat(): void {
  if (typeof window === "undefined") return;
  if (!storageListenerAttached) {
    storageListenerAttached = true;
    window.addEventListener("storage", (event) => {
      if (event.key !== ASSISTANT_CHAT_STORAGE_KEY) return;
      const stored = readStoredState();
      setSnapshot({ ...snapshot, ...stored }, false);
    });
  }
  if (hydrated) return;
  hydrated = true;
  const stored = readStoredState();
  if (stored.messages.length > 0 || stored.failedMessage !== null) {
    setSnapshot({ ...snapshot, ...stored }, false);
  }
}

export function subscribeAssistantChat(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAssistantChatSnapshot(): AssistantChatSnapshot {
  return snapshot;
}

export function getAssistantChatServerSnapshot(): AssistantChatSnapshot {
  return SERVER_SNAPSHOT;
}

export function useAssistantChat(): AssistantChatSnapshot {
  return useSyncExternalStore(
    subscribeAssistantChat,
    getAssistantChatSnapshot,
    getAssistantChatServerSnapshot,
  );
}

export function nextAssistantMessageId(): string {
  idCounter += 1;
  return `msg-${idCounter}`;
}

export function setAssistantPending(pending: boolean): void {
  if (snapshot.pending === pending) return;
  setSnapshot({ ...snapshot, pending }, false);
}

export function setAssistantFailedMessage(failedMessage: string | null): void {
  if (snapshot.failedMessage === failedMessage) return;
  setSnapshot({ ...snapshot, failedMessage });
}

export function appendAssistantEntry(entry: Entry): void {
  setSnapshot({
    ...snapshot,
    messages: [...snapshot.messages, entry].slice(-MAX_PERSISTED_MESSAGES),
  });
}

export function updateAssistantMessages(updater: (messages: Entry[]) => Entry[]): void {
  setSnapshot({
    ...snapshot,
    messages: updater(snapshot.messages).slice(-MAX_PERSISTED_MESSAGES),
  });
}

export function clearAssistantChat(): void {
  setSnapshot({ messages: [], pending: false, failedMessage: null });
}

export function resetAssistantChatStoreForTests(): void {
  snapshot = SERVER_SNAPSHOT;
  hydrated = false;
  idCounter = 0;
  listeners.clear();
}
