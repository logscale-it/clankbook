/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SUPPORT_URL,
  SUPPORT_EMAIL,
  buildGithubIssueUrl,
  buildMailtoUrl,
  buildSupportEndpoint,
  sanitizeLogs,
  submitSupportReport,
} from "../src/lib/support";

describe("support helpers", () => {
  test("buildSupportEndpoint uses default server or custom cloud URL", () => {
    expect(buildSupportEndpoint()).toBe(`${DEFAULT_SUPPORT_URL}/api/support`);
    expect(buildSupportEndpoint("https://cloud.example.com/")).toBe(
      "https://cloud.example.com/api/support",
    );
  });

  test("sanitizeLogs redacts PII keys and keeps newest lines within limit", () => {
    const raw = [
      JSON.stringify({ level: "INFO", message: "old line " + "x".repeat(120) }),
      JSON.stringify({
        level: "ERROR",
        message: "PDF failed",
        fields: { customer_email: "alice@example.com", iban: "DE89370400440532013000" },
      }),
    ];
    const clean = sanitizeLogs(raw, 200);
    expect(clean).toContain("PDF failed");
    expect(clean).not.toContain("alice@example.com");
    expect(clean).not.toContain("DE89370400440532013000");
    expect(clean).toContain("[REDACTED:");
    expect(clean).not.toContain("old line");
  });

  test("buildGithubIssueUrl and buildMailtoUrl encode report details", () => {
    const report = {
      category: "bug" as const,
      subject: "PDF export fails",
      message: "Got Unknown error",
      app_mode: "local" as const,
      app_version: "0.2.3",
      logs: '{"level":"ERROR"}',
    };
    const gh = new URL(buildGithubIssueUrl(report));
    expect(gh.origin + gh.pathname).toBe(
      "https://github.com/logscale-it/clankbook/issues/new",
    );
    expect(gh.searchParams.get("title")).toBe("PDF export fails");
    expect(gh.searchParams.get("labels")).toBe("bug");
    expect(gh.searchParams.get("body")).toContain("Got Unknown error");
    expect(gh.searchParams.get("body")).toContain('{"level":"ERROR"}');

    const mail = buildMailtoUrl(report);
    expect(mail.startsWith(`mailto:${SUPPORT_EMAIL}?`)).toBe(true);
    expect(mail).toContain(encodeURIComponent("PDF export fails"));
    expect(mail).toContain(encodeURIComponent("Got Unknown error"));
  });

  test("submitSupportReport posts JSON and returns report id", async () => {
    let seenUrl = "";
    let seenBody = "";
    const res = await submitSupportReport(
      {
        category: "complaint",
        subject: "Slow PDF",
        message: "Takes a long time",
        app_mode: "local",
      },
      {
        serverUrl: "https://api.test.local",
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          seenUrl = String(url);
          seenBody = String(init?.body ?? "");
          return new Response(JSON.stringify({ id: 42, status: "open" }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }) as typeof fetch,
      },
    );
    expect(seenUrl).toBe("https://api.test.local/api/support");
    expect(JSON.parse(seenBody)).toMatchObject({
      category: "complaint",
      subject: "Slow PDF",
    });
    expect(res).toEqual({ id: 42, status: "open" });
  });

  test("submitSupportReport throws server error code on non-2xx", async () => {
    await expect(
      submitSupportReport(
        { category: "bug", subject: "x", message: "y" },
        {
          fetchImpl: (async () =>
            new Response(JSON.stringify({ error: "too_many_requests" }), {
              status: 429,
              headers: { "Content-Type": "application/json" },
            })) as unknown as typeof fetch,
        },
      ),
    ).rejects.toThrow("too_many_requests");
  });
});
