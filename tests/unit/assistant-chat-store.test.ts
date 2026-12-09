import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ASSISTANT_CHAT_STORAGE_KEY,
  appendAssistantEntry,
  clearAssistantChat,
  getAssistantChatSnapshot,
  hydrateAssistantChat,
  nextAssistantMessageId,
  resetAssistantChatStoreForTests,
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
    dispatchStorage: (key: string | null, newValue: string | null) => {
      if (newValue === null) store.delete(key ?? "");
      else if (key) store.set(key, newValue);
      for (const handler of listeners.get("storage") ?? []) {
        handler({ key });
      }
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

  it("persists messages across hydration and avoids ID collisions", () => {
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

    // Simulate navigating back after a full reload into a fresh module state.
    resetAssistantChatStoreForTests();
    const restoredWindow = createFakeWindow({ [ASSISTANT_CHAT_STORAGE_KEY]: saved! });
    vi.stubGlobal("window", restoredWindow);

    hydrateAssistantChat();
    const restored = getAssistantChatSnapshot();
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

  it("ignores corrupted storage and clears storage on New chat", () => {
    const fakeWindow = createFakeWindow({
      [ASSISTANT_CHAT_STORAGE_KEY]: "{not-valid-json",
    });
    vi.stubGlobal("window", fakeWindow);

    hydrateAssistantChat();
    expect(getAssistantChatSnapshot().messages).toEqual([]);

    appendAssistantEntry({
      kind: "invoice",
      message: {
        id: nextAssistantMessageId(),
        text: "Saved draft invoice INV-0001.",
        link: { href: "/invoices/1", label: "View invoice" },
      },
    });
    expect(fakeWindow.rawStore.has(ASSISTANT_CHAT_STORAGE_KEY)).toBe(true);

    clearAssistantChat();
    expect(getAssistantChatSnapshot().messages).toEqual([]);
    expect(fakeWindow.rawStore.has(ASSISTANT_CHAT_STORAGE_KEY)).toBe(false);
  });
});
