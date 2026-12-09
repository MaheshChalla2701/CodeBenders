import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ASSISTANT_CHAT_STORAGE_KEY,
  LEGACY_CHAT_STORAGE_KEY,
  appendAssistantEntry,
  clearAllAssistantHistory,
  clearAssistantChat,
  deleteAssistantChat,
  getAssistantChatSnapshot,
  hydrateAssistantChat,
  nextAssistantMessageId,
  resetAssistantChatStoreForTests,
  selectAssistantChat,
  setAssistantFailedMessage,
  setAssistantPending,
} from "@/components/assistant/assistant-chat-store";

function createFakeWindow(initialStorage: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initialStorage));
  const listeners = new Map<string, Array<(event: { key: string | null }) => void>>();

  return {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
    addEventListener: (type: string, handler: (event: { key: string | null }) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
    rawStore: store,
  };
}

describe("assistant chat store", () => {
  beforeEach(() => {
    resetAssistantChatStoreForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persists active conversation and history across hydration and avoids ID collisions", () => {
    const fakeWindow = createFakeWindow();
    vi.stubGlobal("window", fakeWindow);

    hydrateAssistantChat();
    const id1 = nextAssistantMessageId();
    appendAssistantEntry({
      kind: "chat",
      id: id1,
      role: "user",
      content: "Create an invoice of 5000 for Aurora Brands",
    });
    setAssistantFailedMessage("retry me");
    setAssistantPending(true);

    const saved = fakeWindow.rawStore.get(ASSISTANT_CHAT_STORAGE_KEY);
    expect(saved).toBeTruthy();

    resetAssistantChatStoreForTests();
    const restoredWindow = createFakeWindow({ [ASSISTANT_CHAT_STORAGE_KEY]: saved! });
    vi.stubGlobal("window", restoredWindow);

    hydrateAssistantChat();
    const restored = getAssistantChatSnapshot();
    expect(restored.sessions).toHaveLength(1);
    expect(restored.messages).toHaveLength(1);
    expect(restored.messages[0]).toMatchObject({
      kind: "chat",
      id: "msg-1",
      role: "user",
      content: "Create an invoice of 5000 for Aurora Brands",
    });
    expect(restored.failedMessage).toBe("retry me");
    expect(restored.pending).toBe(false);
    expect(nextAssistantMessageId()).toBe("msg-2");
  });

  it("archives chats on New chat and allows reopening and continuing previous chats", () => {
    const fakeWindow = createFakeWindow();
    vi.stubGlobal("window", fakeWindow);

    hydrateAssistantChat();
    appendAssistantEntry({
      kind: "chat",
      id: nextAssistantMessageId(),
      role: "user",
      content: "First conversation",
    });
    const firstChatId = getAssistantChatSnapshot().activeChatId;
    expect(firstChatId).toBeTruthy();

    // Start new chat -> active screen clears, first conversation stays in history
    clearAssistantChat();
    expect(getAssistantChatSnapshot().activeChatId).toBeNull();
    expect(getAssistantChatSnapshot().messages).toEqual([]);
    expect(getAssistantChatSnapshot().sessions).toHaveLength(1);

    appendAssistantEntry({
      kind: "chat",
      id: nextAssistantMessageId(),
      role: "user",
      content: "Second conversation",
    });
    expect(getAssistantChatSnapshot().sessions).toHaveLength(2);

    // Reopen first conversation and continue in it
    selectAssistantChat(firstChatId!);
    expect(getAssistantChatSnapshot().activeChatId).toBe(firstChatId);
    expect(getAssistantChatSnapshot().messages).toHaveLength(1);

    appendAssistantEntry({
      kind: "chat",
      id: nextAssistantMessageId(),
      role: "assistant",
      content: "Continuing first conversation",
    });
    expect(getAssistantChatSnapshot().messages).toHaveLength(2);
    const updatedFirst = getAssistantChatSnapshot().sessions.find((s) => s.id === firstChatId);
    expect(updatedFirst?.messages).toHaveLength(2);

    // Delete first conversation -> clears active view and keeps second
    deleteAssistantChat(firstChatId!);
    expect(getAssistantChatSnapshot().activeChatId).toBeNull();
    expect(getAssistantChatSnapshot().sessions).toHaveLength(1);

    clearAllAssistantHistory();
    expect(getAssistantChatSnapshot().sessions).toEqual([]);
    expect(fakeWindow.rawStore.has(ASSISTANT_CHAT_STORAGE_KEY)).toBe(false);
  });

  it("migrates legacy single-chat storage and ignores corrupted JSON", () => {
    const fakeWindow = createFakeWindow({
      [LEGACY_CHAT_STORAGE_KEY]: JSON.stringify({
        messages: [
          { kind: "chat", id: "msg-4", role: "user", content: "Legacy question" },
        ],
        failedMessage: null,
      }),
    });
    vi.stubGlobal("window", fakeWindow);

    hydrateAssistantChat();
    const snap = getAssistantChatSnapshot();
    expect(snap.sessions).toHaveLength(1);
    expect(snap.messages[0]).toMatchObject({ content: "Legacy question" });
    expect(fakeWindow.rawStore.has(LEGACY_CHAT_STORAGE_KEY)).toBe(false);
    expect(fakeWindow.rawStore.has(ASSISTANT_CHAT_STORAGE_KEY)).toBe(true);

    resetAssistantChatStoreForTests();
    vi.stubGlobal("window", createFakeWindow({ [ASSISTANT_CHAT_STORAGE_KEY]: "{bad-json" }));
    hydrateAssistantChat();
    expect(getAssistantChatSnapshot().sessions).toEqual([]);
  });
});
