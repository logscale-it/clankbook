/**
 * User support, bug report, and feedback helpers.
 *
 * Reports can be submitted directly to `bookie-server` (`POST /api/support`),
 * which stores them centrally for inspection and works for both local desktop
 * users (anonymous) and signed-in cloud/web users (attaching account context).
 * Pre-filled GitHub Issue and mailto: URLs are provided as alternative channels.
 */

import { invoke } from "@tauri-apps/api/core";
import pkg from "../../package.json";
import { cloud, cloudAuthInit } from "$lib/cloud";
import { redact } from "$lib/logger";
import { isTauri, isWeb } from "$lib/platform";
import { messageForUnknown } from "$lib/shared/errors";

export const DEFAULT_SUPPORT_URL = "https://api.clankbook.app";
export const SUPPORT_EMAIL = "info@logscale-it.com";
export const GITHUB_ISSUES_URL =
  "https://github.com/logscale-it/clankbook/issues/new";

export type SupportCategory = "bug" | "complaint" | "feature" | "question";
export type SupportAppMode = "local" | "cloud" | "web";

export interface SupportReportPayload {
  category: SupportCategory;
  subject: string;
  message: string;
  reply_email?: string;
  app_mode?: SupportAppMode;
  app_version?: string;
  platform?: string;
  logs?: string;
}

export interface SupportReportResult {
  id: number;
  status: string;
}

export function detectAppContext(): {
  app_mode: SupportAppMode;
  app_version: string;
  platform: string;
} {
  const app_mode: SupportAppMode = isWeb()
    ? "web"
    : cloud()
      ? "cloud"
      : "local";
  const platform =
    typeof navigator !== "undefined"
      ? (navigator.userAgent || navigator.platform || "unknown").slice(0, 128)
      : "unknown";
  return { app_mode, app_version: pkg.version, platform };
}

export function buildSupportEndpoint(sessionUrl?: string | null): string {
  const base = (sessionUrl || DEFAULT_SUPPORT_URL).replace(/\/+$/, "");
  return `${base}/api/support`;
}

/**
 * Redact PII keys from JSON-line diagnostic logs and cap size so payloads
 * stay under the server limit (64 KB).
 */
export function sanitizeLogs(lines: string[], maxChars = 60_000): string {
  const out: string[] = [];
  let total = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    let formatted = raw;
    try {
      const parsed: unknown = JSON.parse(raw);
      formatted = JSON.stringify(redact(parsed));
    } catch {
      // Plain text log line: keep as-is.
    }
    const cost = formatted.length + 1;
    if (total + cost > maxChars) break;
    out.push(formatted);
    total += cost;
  }
  return out.reverse().join("\n");
}

function formatReportBody(report: SupportReportPayload, maxLogs = 2_000): string {
  const meta = [
    `Category: ${report.category}`,
    report.app_mode ? `Mode: ${report.app_mode}` : "",
    report.app_version ? `Version: ${report.app_version}` : "",
    report.platform ? `Platform: ${report.platform}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const parts = [meta, "", report.message.trim()];
  if (report.logs && report.logs.trim()) {
    const snippet = report.logs.trim().slice(-maxLogs);
    parts.push("", "Diagnostics:", "```", snippet, "```");
  }
  return parts.join("\n");
}

const GITHUB_LABELS: Record<SupportCategory, string> = {
  bug: "bug",
  complaint: "feedback",
  feature: "enhancement",
  question: "question",
};

export function buildGithubIssueUrl(report: SupportReportPayload): string {
  const params = new URLSearchParams({
    title: report.subject.trim() || `[${report.category}] Clankbook feedback`,
    body: formatReportBody(report, 1_500),
    labels: GITHUB_LABELS[report.category],
  });
  return `${GITHUB_ISSUES_URL}?${params.toString()}`;
}

export function buildMailtoUrl(report: SupportReportPayload): string {
  const subject = `[Clankbook ${report.category}] ${report.subject.trim()}`.trim();
  const body = formatReportBody(report, 1_000).replace(/```/g, "");
  const query = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return `mailto:${SUPPORT_EMAIL}?${query}`;
}

export async function submitSupportReport(
  payload: SupportReportPayload,
  opts?: { fetchImpl?: typeof fetch; serverUrl?: string },
): Promise<SupportReportResult> {
  const session = cloud();
  const url = buildSupportEndpoint(opts?.serverUrl ?? session?.url);
  const auth = session && !opts?.serverUrl ? cloudAuthInit(session) : null;

  // In the Tauri desktop app, route through Rust/ureq so macOS WKWebView
  // cross-origin fetch quirks ("Load failed") never block bug reports.
  if (isTauri() && !opts?.fetchImpl) {
    try {
      return await invoke<SupportReportResult>("submit_support_report", {
        url,
        payload,
        authorization: auth?.headers?.Authorization ?? null,
      });
    } catch (err) {
      throw new Error(messageForUnknown(err));
    }
  }

  const doFetch = opts?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(auth?.headers ?? {}),
      },
      ...(auth?.credentials ? { credentials: auth.credentials } : {}),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  const data = (await res.json().catch(() => null)) as
    | { id?: unknown; status?: unknown; error?: unknown }
    | null;
  if (!res.ok || !data || typeof data.id !== "number") {
    const code =
      data && typeof data.error === "string"
        ? data.error
        : `HTTP ${res.status}`;
    throw new Error(code);
  }
  return {
    id: data.id,
    status: typeof data.status === "string" ? data.status : "open",
  };
}
