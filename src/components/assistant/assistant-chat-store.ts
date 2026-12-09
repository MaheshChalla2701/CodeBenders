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

export type AssistantChatSession = {
  id: string;
  title: string;
  updatedAt: string;
  messages: Entry[];
  failedMessage: string | null;
};

export type AssistantChatSnapshot = {
  activeChatId: string | null;
  sessions: AssistantChatSession[];
  messages: Entry[];
  pending: boolean;
  failedMessage: string | null;
};

export const LEGACY_CHAT_STORAGE_KEY = "cashpilot.assistant.chat.v1";
export const ASSISTANT_CHAT_STORAGE_KEY = "cashpilot.assistant.sessions.v1";
const MAX_PERSISTED_MESSAGES = 60;
const MAX_SESSIONS = 30;

const SERVER_SNAPSHOT: AssistantChatSnapshot = {
  activeChatId: null,
  sessions: [],
  messages: [],
  pending: false,
  failedMessage: null,
};

let snapshot: AssistantChatSnapshot = SERVER_SNAPSHOT;
let hydrated = false;
let storageListenerAttached = false;
let idCounter = 0;
let sessionCounter = 0;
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

function deriveChatTitle(messages: ReadonlyArray<Entry>): string {
  for (const entry of messages) {
    if (entry.kind === "chat" && entry.role === "user") {
      const clean = entry.content.replace(/\s+/g, " ").trim();
      if (clean) return clean.length > 56 ? `${clean.slice(0, 55)}…` : clean;
    }
  }
  for (const entry of messages) {
    const text = entry.kind === "chat" ? entry.content : entry.message.text;
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean) return clean.length > 56 ? `${clean.slice(0, 55)}…` : clean;
  }
  return "New conversation";
}

function nextSessionId(): string {
  sessionCounter += 1;
  return `chat-${Date.now()}-${sessionCounter}`;
}

function isValidSession(value: unknown): value is AssistantChatSession {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== "string" || !candidate.id) return false;
  if (!Array.isArray(candidate.messages)) return false;
  return candidate.messages.filter(isValidEntry).length > 0;
}

function normalizeSession(raw: AssistantChatSession): AssistantChatSession {
  const messages = raw.messages.filter(isValidEntry).slice(-MAX_PERSISTED_MESSAGES);
  return {
    id: raw.id,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : deriveChatTitle(messages),
    updatedAt:
      typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt))
        ? raw.updatedAt
        : new Date().toISOString(),
    messages,
    failedMessage: typeof raw.failedMessage === "string" ? raw.failedMessage : null,
  };
}

function readStoredState(): Pick<
  AssistantChatSnapshot,
  "activeChatId" | "sessions" | "messages" | "failedMessage"
> {
  if (typeof window === "undefined") {
    return { activeChatId: null, sessions: [], messages: [], failedMessage: null };
  }

  try {
    const raw = window.localStorage.getItem(ASSISTANT_CHAT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        activeChatId?: unknown;
        sessions?: unknown;
      } | null;
      if (parsed && typeof parsed === "object") {
        const sessions = Array.isArray(parsed.sessions)
          ? parsed.sessions
              .filter(isValidSession)
              .map(normalizeSession)
              .slice(0, MAX_SESSIONS)
          : [];
        const activeChatId =
          typeof parsed.activeChatId === "string" &&
          sessions.some((session) => session.id === parsed.activeChatId)
            ? parsed.activeChatId
            : null;
        const active = activeChatId
          ? sessions.find((session) => session.id === activeChatId) ?? null
          : null;
        return {
          activeChatId,
          sessions,
          messages: active?.messages ?? [],
          failedMessage: active?.failedMessage ?? null,
        };
      }
    }

    // One-time migration from legacy single-chat key if present.
    const legacyRaw = window.localStorage.getItem(LEGACY_CHAT_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as {
        messages?: unknown;
        failedMessage?: unknown;
      } | null;
      if (legacy && typeof legacy === "object") {
        const messages = Array.isArray(legacy.messages)
          ? legacy.messages.filter(isValidEntry).slice(-MAX_PERSISTED_MESSAGES)
          : [];
        const failedMessage =
          typeof legacy.failedMessage === "string" ? legacy.failedMessage : null;
        if (messages.length > 0) {
          const migrated: AssistantChatSession = {
            id: nextSessionId(),
            title: deriveChatTitle(messages),
            updatedAt: new Date().toISOString(),
            messages,
            failedMessage,
          };
          return {
            activeChatId: migrated.id,
            sessions: [migrated],
            messages: migrated.messages,
            failedMessage: migrated.failedMessage,
          };
        }
      }
    }
  } catch {
    // Ignore invalid JSON.
  }

  return { activeChatId: null, sessions: [], messages: [], failedMessage: null };
}

function persistState(next: AssistantChatSnapshot) {
  if (typeof window === "undefined" || !hydrated) return;
  try {
    if (next.sessions.length === 0) {
      window.localStorage.removeItem(ASSISTANT_CHAT_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_CHAT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(
      ASSISTANT_CHAT_STORAGE_KEY,
      JSON.stringify({
        activeChatId: next.activeChatId,
        sessions: next.sessions.slice(0, MAX_SESSIONS),
      }),
    );
    window.localStorage.removeItem(LEGACY_CHAT_STORAGE_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors; in-memory state still works.
  }
}

function setSnapshot(next: AssistantChatSnapshot, shouldPersist = true) {
  snapshot = next;
  for (const session of next.sessions) {
    syncIdCounter(session.messages);
  }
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
  if (stored.sessions.length > 0 || stored.activeChatId !== null) {
    setSnapshot({ ...snapshot, ...stored }, true);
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

function upsertActiveSession(
  messages: Entry[],
  failedMessage: string | null,
  targetChatId?: string | null,
  bumpTimestamp = true,
): AssistantChatSnapshot {
  const bounded = messages.slice(-MAX_PERSISTED_MESSAGES);
  if (bounded.length === 0 && failedMessage === null) {
    return {
      ...snapshot,
      messages: [],
      failedMessage: null,
    };
  }

  const chatId = targetChatId ?? snapshot.activeChatId ?? nextSessionId();
  const existing = snapshot.sessions.find((session) => session.id === chatId);
  const updatedSession: AssistantChatSession = {
    id: chatId,
    title: deriveChatTitle(bounded),
    updatedAt: bumpTimestamp || !existing ? new Date().toISOString() : existing.updatedAt,
    messages: bounded,
    failedMessage,
  };

  const remaining = snapshot.sessions.filter((session) => session.id !== chatId);
  const sessions = (bumpTimestamp || !existing
    ? [updatedSession, ...remaining]
    : snapshot.sessions.map((session) => (session.id === chatId ? updatedSession : session))
  ).slice(0, MAX_SESSIONS);

  const isViewingThisChat =
    targetChatId === undefined ||
    snapshot.activeChatId === null ||
    snapshot.activeChatId === chatId;

  return {
    ...snapshot,
    activeChatId: isViewingThisChat ? chatId : snapshot.activeChatId,
    sessions,
    messages: isViewingThisChat ? bounded : snapshot.messages,
    failedMessage: isViewingThisChat ? failedMessage : snapshot.failedMessage,
  };
}

export function ensureActiveAssistantChatId(): string {
  if (snapshot.activeChatId) return snapshot.activeChatId;
  const newId = nextSessionId();
  setSnapshot({ ...snapshot, activeChatId: newId }, false);
  return newId;
}

export function setAssistantFailedMessage(
  failedMessage: string | null,
  targetChatId?: string | null,
): void {
  const id = targetChatId ?? snapshot.activeChatId;
  if (!id && failedMessage === null) return;
  const targetSession = id
    ? snapshot.sessions.find((session) => session.id === id)
    : undefined;
  const currentMessages = targetSession?.messages ?? snapshot.messages;
  if (currentMessages.length === 0 && failedMessage === null) {
    setSnapshot({ ...snapshot, failedMessage: null }, false);
    return;
  }
  setSnapshot(upsertActiveSession(currentMessages, failedMessage, id, false));
}

export function appendAssistantEntry(entry: Entry, targetChatId?: string | null): void {
  const id = targetChatId ?? snapshot.activeChatId ?? nextSessionId();
  const targetSession = snapshot.sessions.find((session) => session.id === id);
  const baseMessages =
    targetSession?.messages ??
    (snapshot.activeChatId === id || snapshot.activeChatId === null ? snapshot.messages : []);
  const currentFailed = targetSession?.failedMessage ?? snapshot.failedMessage;
  setSnapshot(upsertActiveSession([...baseMessages, entry], currentFailed, id, true));
}

export function updateAssistantMessages(
  updater: (messages: Entry[]) => Entry[],
  targetChatId?: string | null,
): void {
  const id = targetChatId ?? snapshot.activeChatId;
  const targetSession = id
    ? snapshot.sessions.find((session) => session.id === id)
    : undefined;
  const baseMessages = targetSession?.messages ?? snapshot.messages;
  const currentFailed = targetSession?.failedMessage ?? snapshot.failedMessage;
  setSnapshot(upsertActiveSession(updater(baseMessages), currentFailed, id, false));
}

/**
 * Starts a fresh chat while preserving any existing conversations in history.
 */
export function clearAssistantChat(): void {
  setSnapshot({
    ...snapshot,
    activeChatId: null,
    messages: [],
    pending: false,
    failedMessage: null,
  });
}

export function selectAssistantChat(chatId: string): void {
  const target = snapshot.sessions.find((session) => session.id === chatId);
  if (!target) return;
  setSnapshot({
    ...snapshot,
    activeChatId: target.id,
    messages: target.messages,
    failedMessage: target.failedMessage,
    pending: false,
  });
}

export function deleteAssistantChat(chatId: string): void {
  const sessions = snapshot.sessions.filter((session) => session.id !== chatId);
  const deletingActive = snapshot.activeChatId === chatId;
  setSnapshot({
    ...snapshot,
    activeChatId: deletingActive ? null : snapshot.activeChatId,
    sessions,
    messages: deletingActive ? [] : snapshot.messages,
    failedMessage: deletingActive ? null : snapshot.failedMessage,
    pending: deletingActive ? false : snapshot.pending,
  });
}

export function clearAllAssistantHistory(): void {
  setSnapshot({
    activeChatId: null,
    sessions: [],
    messages: [],
    pending: false,
    failedMessage: null,
  });
}

export function resetAssistantChatStoreForTests(): void {
  snapshot = SERVER_SNAPSHOT;
  hydrated = false;
  idCounter = 0;
  sessionCounter = 0;
  listeners.clear();
}
