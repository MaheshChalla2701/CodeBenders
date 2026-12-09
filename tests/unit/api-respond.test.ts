import { afterEach, describe, expect, it, vi } from "vitest";
import { isForbiddenOrigin, readJsonBody } from "@/lib/api/respond";

describe("API request safety", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("accepts only loopback origins on the configured app port", () => {
    expect(
      isForbiddenOrigin(new Request("http://127.0.0.1:3000/api/test", {
        headers: { origin: "http://127.0.0.1:3000" },
      })),
    ).toBe(false);
    expect(
      isForbiddenOrigin(new Request("http://127.0.0.1:3000/api/test", {
        headers: { origin: "http://localhost:4000" },
      })),
    ).toBe(true);
    expect(
      isForbiddenOrigin(new Request("http://127.0.0.1:3000/api/test", {
        headers: { origin: "https://localhost:3000" },
      })),
    ).toBe(true);
  });

  it("accepts configured production origins and rejects other sites", () => {
    vi.stubEnv("APP_ORIGIN", "https://code-benders.vercel.app");

    expect(
      isForbiddenOrigin(new Request("https://code-benders.vercel.app/api/test", {
        headers: { origin: "https://code-benders.vercel.app" },
      })),
    ).toBe(false);
    expect(
      isForbiddenOrigin(new Request("https://attacker.example/api/test", {
        headers: { origin: "https://attacker.example" },
      })),
    ).toBe(true);
  });

  it("normalizes quoted or bare configured origins and Vercel system URLs", () => {
    vi.stubEnv("APP_ORIGIN", '"code-benders.vercel.app"');
    vi.stubEnv("VERCEL_URL", "code-benders-git-main-maahiiiii.vercel.app");

    expect(
      isForbiddenOrigin(new Request("https://code-benders.vercel.app/api/test", {
        headers: { origin: "https://code-benders.vercel.app" },
      })),
    ).toBe(false);
    expect(
      isForbiddenOrigin(new Request("https://code-benders-git-main-maahiiiii.vercel.app/api/test", {
        headers: { origin: "https://code-benders-git-main-maahiiiii.vercel.app" },
      })),
    ).toBe(false);
  });

  it("accepts same-host Vercel proxy origins and rejects mismatched or cross-site origins", () => {
    expect(
      isForbiddenOrigin(new Request("https://code-benders-preview.vercel.app/api/test", {
        headers: {
          origin: "https://code-benders-preview.vercel.app",
          "x-forwarded-host": "code-benders-preview.vercel.app",
          "x-forwarded-proto": "https",
          "sec-fetch-site": "same-origin",
        },
      })),
    ).toBe(false);
    expect(
      isForbiddenOrigin(new Request("https://code-benders-preview.vercel.app/api/test", {
        headers: {
          origin: "https://attacker.example",
          "x-forwarded-host": "code-benders-preview.vercel.app",
          "x-forwarded-proto": "https",
          "sec-fetch-site": "cross-site",
        },
      })),
    ).toBe(true);
    expect(
      isForbiddenOrigin(new Request("https://code-benders-preview.vercel.app/api/test", {
        headers: {
          origin: "https://code-benders-preview.vercel.app",
          "x-forwarded-host": "code-benders-preview.vercel.app",
          "x-forwarded-proto": "https",
          "sec-fetch-site": "cross-site",
        },
      })),
    ).toBe(true);
  });

  it("rejects oversized JSON before parsing", async () => {
    const result = await readJsonBody(
      new Request("http://127.0.0.1:3000/api/test", {
        method: "POST",
        headers: { "content-length": "1000001" },
        body: "{}",
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(413);
  });

  it("parses valid JSON and rejects malformed JSON", async () => {
    const valid = await readJsonBody(
      new Request("http://127.0.0.1:3000/api/test", { method: "POST", body: '{"ok":true}' }),
    );
    expect(valid.ok).toBe(true);

    const invalid = await readJsonBody(
      new Request("http://127.0.0.1:3000/api/test", { method: "POST", body: "{" }),
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.response.status).toBe(400);
  });
});
