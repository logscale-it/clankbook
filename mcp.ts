// MCP server (stdio) for Clankbook Cloud: incoming invoices (Eingangsrechnungen) with
// receipt files and corrections, companies (Kunden/Lieferanten) with DATEV accounts,
// DATEV tenant settings, prioritized bank booking rules, bank statement CSV imports and
// per-row account overrides, pre-export DATEV validation/preview and CP1252 EXTF exports,
// plus projects and time entries (Stundenbuchungen). A thin client of the clankbook-server
// REST API, so tenancy, authz, validation and the audit trail stay there.
//
// Auth is an API token the member creates in the desktop app (Einstellungen -> Konto ->
// API-Token): bound to one company, limited to the calls below (the DATEV export also
// needs the member's reports permission), revocable there.
// No password ever reaches this script.
//
// Works with any MCP stdio client (Antigravity, Gemini CLI, OpenAI Codex, Claude Code,
// Claude Desktop, Cursor, VS Code, Windsurf, OpenCode, ...):
//
//   agy mcp add -e CLANKBOOK_URL=https://... -e CLANKBOOK_TOKEN=bk.... clankbook -- bun /path/to/mcp.ts
//   gemini mcp add -e CLANKBOOK_URL=https://... -e CLANKBOOK_TOKEN=bk.... clankbook bun /path/to/mcp.ts
//   codex mcp add clankbook --env CLANKBOOK_URL=https://... --env CLANKBOOK_TOKEN=bk.... -- bun /path/to/mcp.ts
//   claude mcp add clankbook -e CLANKBOOK_URL=https://... -e CLANKBOOK_TOKEN=bk.... -- bun /path/to/mcp.ts
//
// Standalone on purpose (only Node/Bun built-ins): one file to download and run.
// Hand-written JSON-RPC (newline-delimited, the MCP stdio transport): four methods, no SDK.

import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export type Cfg = { url: string; token: string };
type Args = Record<string, any>;

function config(): Cfg {
  const url = (process.env.CLANKBOOK_URL ?? process.env.BOOKIE_URL ?? "").replace(/\/+$/, ""),
    token = process.env.CLANKBOOK_TOKEN ?? process.env.BOOKIE_TOKEN ?? "";
  if (!url || !token) throw new Error("CLANKBOOK_URL and CLANKBOOK_TOKEN are not set (token: Clankbook -> Einstellungen -> Konto -> API-Token)");
  // The token must not cross the network in clear text.
  if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$)/.test(url)) throw new Error("CLANKBOOK_URL must be https:// (http only for localhost)");
  return { url, token };
}

const isLocalUrl = (u: string) => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(u);

function isPrivateOrLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1" || h === "0.0.0.0" || h.endsWith(".local")) return true;
  if (/^(127\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return true;
  if (/^(fc|fd|fe80:)/i.test(h)) return true;
  return false;
}

function validatePresignedUrl(raw: unknown, serverUrl: string): string {
  if (typeof raw !== "string") throw new Error("invalid upload url");
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new Error("invalid upload url"); }
  const localServer = isLocalUrl(serverUrl);
  if (parsed.protocol !== "https:" && !(localServer && parsed.protocol === "http:")) {
    throw new Error("presigned upload url must use https");
  }
  if (!parsed.searchParams.has("X-Amz-Signature")) {
    throw new Error("presigned upload url missing signature");
  }
  if (!localServer && isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error("presigned upload url cannot target private or loopback host");
  }
  return parsed.toString();
}

function safeFileInDir(dir: string, fileName: unknown): string {
  if (typeof fileName !== "string" || !fileName || fileName.includes("/") || fileName.includes("\\") || fileName.includes("\0") || fileName === "." || fileName === ".." || fileName !== basename(fileName)) {
    throw new Error("unsafe server file_name");
  }
  const baseDir = resolve(dir);
  const target = resolve(baseDir, fileName);
  const prefix = baseDir.endsWith(sep) ? baseDir : baseDir + sep;
  if (!target.startsWith(prefix)) throw new Error("path escapes target directory");
  return target;
}

async function api(c: Cfg, path: string, method = "GET", body?: unknown): Promise<any> {
  const res = await fetch(c.url + path, {
    method,
    headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${data?.error ?? ""}${res.status === 401 ? " (API token invalid or revoked)" : ""}`);
  return data;
}

// --- receipts ---

// The receipt types clankbook-server accepts.
const TYPES: Record<string, string> = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".xml": "application/xml" };

async function receipt(path: string) {
  const type = TYPES[extname(path).toLowerCase()];
  if (!type) throw new Error(`unsupported file type (pdf, png, jpg, webp, xml): ${path}`);
  const info = await stat(path).catch(() => null);
  if (!info || !info.isFile() || !info.size) throw new Error(`file not found or empty: ${path}`);
  return { type, path, size: info.size, name: basename(path) };
}

// Presigned PUT straight to the bucket, then the confirm that drops a replaced receipt.
async function attach(c: Cfg, id: number, r: Awaited<ReturnType<typeof receipt>>): Promise<Args> {
  const up = await api(c, `/api/incoming-invoices/${id}/receipt-url`, "POST", { content_type: r.type, size: r.size, file_name: r.name });
  const uploadUrl = validatePresignedUrl(up.url, c.url);
  const bytes = await readFile(r.path);
  const put = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": r.type }, body: bytes, redirect: "error", signal: AbortSignal.timeout(120_000) });
  if (!put.ok) throw new Error(`upload failed: ${put.status}`);
  return api(c, `/api/incoming-invoices/${id}/receipt`, "POST", { s3_key: up.invoice.s3_key });
}

// --- tools ---

const INVOICE = ["invoice_number", "invoice_date", "supplier_id", "net_cents", "tax_cents", "status", "paid_date", "notes", "datev_account", "datev_bu_key"];
const COMPANY = ["customer_number", "type", "name", "contact_name", "email", "phone", "website", "street", "postal_code", "city", "country_code", "vat_id", "datev_account", "default_contra_account", "default_bu_key", "datev_bu_key"];
const BOOKING_RULE = ["priority", "name", "partner_name_pattern", "partner_match_mode", "partner_iban", "payment_reference_pattern", "transaction_type", "direction", "contra_account", "bu_key", "customer_id", "booking_text_template", "active"];
const PROJECT = ["customer_id", "project_number", "name", "description", "status", "hourly_rate_cents", "budget_minutes", "budget_cents", "starts_on", "ends_on"];

const pick = (keys: string[], a: Args) => Object.fromEntries(keys.filter((k) => k in a).map((k) => [k, a[k]]));
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
const round2 = (n: number) => Math.round(n * 100) / 100;
const invoice = (r: Args) => ({ id: r.id, ...pick([...INVOICE, "supplier_name", "gross_cents", "file_name"], r), has_document: r.s3_key != null });
const companyOut = (r: Args) => ({
  id: r.id,
  ...pick(COMPANY, r),
  default_bu_key: r.default_bu_key ?? r.datev_bu_key ?? null,
});
const bookingRuleOut = (r: Args) => ({
  id: r.id,
  ...pick(BOOKING_RULE, r),
  active: Boolean(r.active ?? 1),
});
const project = (r: Args) => ({ id: r.id, ...pick(PROJECT, r) });
const timeEntry = (r: Args) => ({
  id: r.id,
  entry_date: r.entry_date,
  project_id: r.project_id ?? null,
  customer_id: r.customer_id ?? null,
  started_at: r.started_at ?? null,
  ended_at: r.ended_at ?? null,
  duration_minutes: r.duration_minutes ?? null,
  hours: r.duration_minutes == null ? null : round2(Number(r.duration_minutes) / 60),
  description: r.description ?? null,
  billable: Boolean(r.billable),
  billed: Boolean(r.billed),
  approved: r.approved_at != null,
  locked: r.approved_at != null || r.source_entry_id != null || Boolean(r.billed),
});

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^\d{2}:\d{2}(:\d{2})?$/;

function normTimestamp(v: unknown, entryDate?: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const s = String(v).trim();
  if (HHMM.test(s)) {
    if (!entryDate || !ISO_DAY.test(entryDate)) throw new Error("entry_date (YYYY-MM-DD) is required when started_at/ended_at uses HH:MM");
    return `${entryDate}T${s.length === 5 ? `${s}:00` : s}`;
  }
  return s;
}

function buildTimePayload(a: Args, requireDuration: boolean): Args {
  const payload: Args = {};
  if (a.entry_date !== undefined) {
    if (typeof a.entry_date !== "string" || !ISO_DAY.test(a.entry_date)) throw new Error("entry_date must be YYYY-MM-DD");
    payload.entry_date = a.entry_date;
  }
  if ("project_id" in a) payload.project_id = a.project_id;
  if ("customer_id" in a) payload.customer_id = a.customer_id;
  if ("description" in a) payload.description = a.description;
  if ("billable" in a) payload.billable = a.billable ? 1 : 0;

  const started = normTimestamp(a.started_at, payload.entry_date);
  const ended = normTimestamp(a.ended_at, payload.entry_date);
  if (started !== undefined) payload.started_at = started;
  if (ended !== undefined) payload.ended_at = ended;

  let mins: number | undefined;
  if (a.duration_minutes !== undefined) {
    if (typeof a.duration_minutes !== "number" || !Number.isInteger(a.duration_minutes) || a.duration_minutes < 0) {
      throw new Error("duration_minutes must be a non-negative integer");
    }
    mins = a.duration_minutes;
  } else if (a.hours !== undefined) {
    if (typeof a.hours !== "number" || !Number.isFinite(a.hours) || a.hours < 0) {
      throw new Error("hours must be a non-negative number");
    }
    mins = Math.round(a.hours * 60);
  } else if (typeof started === "string" && typeof ended === "string") {
    const startMs = Date.parse(started);
    const endMs = Date.parse(ended);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
      throw new Error("ended_at must be a valid timestamp on or after started_at");
    }
    mins = Math.round((endMs - startMs) / 60_000);
  }

  if (mins !== undefined) {
    payload.duration_minutes = mins;
  } else if (requireDuration) {
    throw new Error("provide duration_minutes, hours, or both started_at and ended_at");
  }
  return payload;
}

const sameTimeEntry = (p: Args, r: Args) =>
  p.entry_date === r.entry_date
  && (p.project_id ?? null) === (r.project_id ?? null)
  && (p.duration_minutes ?? null) === (r.duration_minutes ?? null)
  && norm(p.description) === norm(r.description);

// Already booked? Same number (unless the suppliers are known and differ); without a
// number: same supplier, date and gross amount.
const sameInvoice = (a: Args, r: Args) => a.invoice_number
  ? norm(a.invoice_number) === norm(r.invoice_number) && (a.supplier_id == null || r.supplier_id == null || a.supplier_id === r.supplier_id)
  : (a.supplier_id ?? null) === r.supplier_id && a.invoice_date === r.invoice_date && (a.net_cents ?? 0) + (a.tax_cents ?? 0) === r.gross_cents;

const str = { type: "string" }, int = { type: "integer" }, num = { type: "number" }, bool = { type: "boolean" };
const day = { type: "string", description: "YYYY-MM-DD" };

const TOOLS: { name: string; description: string; inputSchema: Args; run: (c: Cfg, a: Args) => Promise<unknown> }[] = [
  {
    name: "find_invoices",
    description: "Search incoming invoices (Eingangsrechnungen) of the active company, newest first, e.g. to check whether one is already booked. All filters optional; returns at most 100 rows plus the total. Amounts are integer cents.",
    inputSchema: { type: "object", properties: {
      query: { type: "string", description: "substring of invoice number, supplier name, notes or file name" },
      supplier_id: int, date_from: day, date_to: day, gross_cents: int,
    } },
    // ponytail: fetches the whole list and filters here; add server-side filters once a company holds tens of thousands of receipts.
    run: async (c, a) => {
      const q = norm(a.query);
      const rows = (await api(c, "/api/incoming-invoices") as Args[]).filter((r) =>
        (!q || [r.invoice_number, r.supplier_name, r.notes, r.file_name].some((v) => norm(v).includes(q)))
        && (a.supplier_id == null || r.supplier_id === a.supplier_id)
        && (!a.date_from || r.invoice_date >= a.date_from) && (!a.date_to || r.invoice_date <= a.date_to)
        && (a.gross_cents == null || r.gross_cents === a.gross_cents));
      return { total: rows.length, invoices: rows.slice(0, 100).map(invoice) };
    },
  },
  {
    name: "add_invoice",
    description: "Book an incoming invoice (Eingangsrechnung), optionally with its document. Refuses and returns duplicate_of when it looks already booked (same invoice number, or same supplier + date + gross); pass allow_duplicate to book anyway. supplier_id must be a company of type lieferant or beides (list_companies / save_company). Amounts are integer cents; gross = net + tax.",
    inputSchema: { type: "object", required: ["invoice_date"], properties: {
      invoice_date: day, invoice_number: str, supplier_id: int, net_cents: int, tax_cents: int,
      status: { type: "string", enum: ["offen", "bezahlt"], description: "default offen" },
      paid_date: { ...day, description: "YYYY-MM-DD, only with status bezahlt (default: invoice_date)" },
      notes: str,
      datev_account: { type: "string", description: "optional DATEV expense account number (4-9 digits, e.g. 4210, 4920)" },
      datev_bu_key: { type: "string", description: "optional DATEV BU key (1-3 digits, e.g. 9 for 19% input VAT)" },
      file_path: { type: "string", description: "absolute path of a local pdf, png, jpg, webp or xml to attach" },
      allow_duplicate: { type: "boolean" },
    } },
    run: async (c, a) => {
      if (!a.allow_duplicate) {
        const dup = (await api(c, "/api/incoming-invoices") as Args[]).filter((r) => sameInvoice(a, r));
        if (dup.length) return { created: false, duplicate_of: dup.map(invoice) };
      }
      const file = a.file_path ? await receipt(a.file_path) : null; // before the insert: a bad path must not leave a row behind
      const row = await api(c, "/api/incoming-invoices", "POST", pick(INVOICE, a));
      if (!file) return { created: true, invoice: invoice(row) };
      try {
        return { created: true, invoice: invoice(await attach(c, row.id, file)) };
      } catch (e) {
        return { created: true, invoice: invoice({ ...row, s3_key: null }), document_error: `${(e as Error).message}; retry with attach_document` };
      }
    },
  },
  {
    name: "update_invoice",
    description: "Update fields of an existing incoming invoice (Eingangsrechnung) by id: toggle status offen <-> bezahlt, set paid_date, correct invoice_number, invoice_date, net_cents, tax_cents (e.g. USD->EUR after bank debit), supplier_id, notes, datev_account or datev_bu_key.",
    inputSchema: { type: "object", required: ["id"], properties: {
      id: int,
      invoice_date: day,
      invoice_number: { type: "string", description: "invoice number (pass null to clear)" },
      supplier_id: { ...int, description: "supplier company id of type lieferant or beides (pass null to clear)" },
      net_cents: int,
      tax_cents: int,
      status: { type: "string", enum: ["offen", "bezahlt"] },
      paid_date: { ...day, description: "YYYY-MM-DD (only when status is bezahlt; cleared automatically when status is offen)" },
      notes: { type: "string", description: "notes (pass null to clear)" },
      datev_account: { type: "string", description: "optional DATEV expense account (4-9 digits, pass null or empty string to clear)" },
      datev_bu_key: { type: "string", description: "optional DATEV BU key (1-3 digits, pass null or empty string to clear)" },
    } },
    run: async (c, a) => {
      if (!Number.isInteger(a.id)) throw new Error("id must be an integer");
      const payload = pick(INVOICE, a);
      if (Object.keys(payload).length === 0) throw new Error("provide at least one field to update");
      const row = await api(c, `/api/incoming-invoices/${a.id}`, "PATCH", payload);
      return { invoice: invoice(row) };
    },
  },
  {
    name: "attach_document",
    description: "Attach a local file (pdf, png, jpg, webp, xml) to an existing incoming invoice; replaces its current document.",
    inputSchema: { type: "object", required: ["invoice_id", "file_path"], properties: { invoice_id: int, file_path: { type: "string", description: "absolute path" } } },
    run: async (c, a) => ({ invoice: invoice(await attach(c, a.invoice_id, await receipt(a.file_path))) }),
  },
  {
    name: "list_companies",
    description: "List the companies (customers and suppliers, the Unternehmen page; not the own company) of the active company. Optional filters.",
    inputSchema: { type: "object", properties: {
      query: { type: "string", description: "substring of name, customer number, VAT ID, e-mail or city" },
      type: { type: "string", enum: ["kunde", "lieferant", "beides"] },
    } },
    run: async (c, a) => {
      const q = norm(a.query);
      return (await api(c, "/api/customers") as Args[])
        .filter((r) => (!a.type || r.type === a.type) && (!q || [r.name, r.customer_number, r.vat_id, r.email, r.city, r.datev_account, r.default_contra_account].some((v) => norm(v).includes(q))))
        .map(companyOut);
    },
  },
  {
    name: "save_company",
    description: "Create a company (customer/supplier), or with id update the given fields of an existing one. type: kunde (default), lieferant or beides; a supplier on incoming invoices needs lieferant or beides. Supports DATEV fields: datev_account (Personenkonto e.g. 70802 / 10801), default_contra_account (direct expense Sachkonto e.g. 4210 / 4920), and default_bu_key (e.g. 9, 8, 94, 95). country_code is ISO 3166 alpha-2 (default DE).",
    inputSchema: { type: "object", properties: {
      id: { type: "integer", description: "omit to create (then name is required)" },
      ...Object.fromEntries(COMPANY.map((k) => [k, str])),
      type: { type: "string", enum: ["kunde", "lieferant", "beides"] },
      datev_account: { type: "string", description: "optional 4-9 digit DATEV account (e.g. Kreditor 70802, Debitor 10801)" },
      default_contra_account: { type: "string", description: "optional direct 4-digit expense account instead of Kreditor (e.g. 4210 Miete, 4920 Vodafone)" },
      default_bu_key: { type: "string", description: "optional DATEV BU key (e.g. 9 = 19% Vorsteuer, 8 = 7%, 94/95 = § 13b Reverse Charge)" },
    } },
    run: async (c, a) => {
      const payload = pick(COMPANY, a);
      const r = a.id == null ? await api(c, "/api/customers", "POST", payload) : await api(c, `/api/customers/${a.id}`, "PATCH", payload);
      return companyOut(r);
    },
  },
  {
    name: "get_datev_settings",
    description: "Read the active company's DATEV tenant settings (consultant/client number, SKR03/SKR04, account length, fiscal year start, tax method soll/ist, private accounts, and default accounts).",
    inputSchema: { type: "object", properties: {} },
    run: async (c) => api(c, "/api/datev-settings"),
  },
  {
    name: "save_datev_settings",
    description: "Update the active company's DATEV tenant settings (requires settings:edit permission). Any omitted field is left unchanged.",
    inputSchema: { type: "object", properties: {
      consultant_number: { type: "string", description: "Beraternummer (1-7 digits, e.g. 419110)" },
      client_number: { type: "string", description: "Mandantennummer (1-5 digits, e.g. 10427)" },
      skr: { type: "string", enum: ["03", "04"], description: "Kontenrahmen SKR03 (03) or SKR04 (04)" },
      account_length: { ...int, description: "Sachkontenlänge (4-8, default 4)" },
      fiscal_year_start: { type: "string", description: "Wirtschaftsjahresbeginn MM-DD (default 01-01)" },
      tax_method: { type: "string", enum: ["soll", "ist"], description: "Versteuerungsart: soll or ist" },
      private_accounts: { type: "string", description: "Comma-separated partner names of private accounts" },
      bank_account: { type: "string", description: "Default bank account (e.g. 1200)" },
      receivables_account: { type: "string", description: "Default Debitoren-Sammelkonto (e.g. 10001)" },
      payables_account: { type: "string", description: "Default Kreditoren-Sammelkonto (e.g. 70000)" },
      private_out_account: { type: "string", description: "Privatentnahme (e.g. 1800)" },
      private_in_account: { type: "string", description: "Privateinlage (e.g. 1890)" },
      clearing_account: { type: "string", description: "Fallback / Ungeklärte Posten (e.g. 1590)" },
      expense_account: { type: "string", description: "Default expense account (e.g. 4900)" },
      revenue_19_account: { type: "string", description: "Revenue 19% VAT account (e.g. 8400)" },
      revenue_7_account: { type: "string", description: "Revenue 7% VAT account (e.g. 8300)" },
      revenue_0_account: { type: "string", description: "Revenue 0% VAT account (e.g. 8120)" },
    } },
    run: async (c, a) => {
      const payload: Args = {};
      for (const k of ["consultant_number", "client_number", "skr", "account_length", "fiscal_year_start", "tax_method", "private_accounts"]) {
        if (k in a) payload[k] = a[k];
      }
      const defMap: Record<string, string> = {
        bank_account: "bank",
        receivables_account: "receivables",
        payables_account: "payables",
        private_out_account: "privateOut",
        private_in_account: "privateIn",
        clearing_account: "clearing",
        expense_account: "expense",
        revenue_19_account: "revenue19",
        revenue_7_account: "revenue7",
        revenue_0_account: "revenue0",
      };
      const touchedDefaults = Object.keys(defMap).filter((k) => k in a);
      if (touchedDefaults.length > 0) {
        const current = await api(c, "/api/datev-settings");
        const merged: Record<string, string> = { ...(current.default_accounts ?? {}) };
        for (const k of touchedDefaults) {
          const targetKey = defMap[k]!;
          const v = a[k];
          if (v === null || v === "") delete merged[targetKey];
          else merged[targetKey] = String(v);
        }
        payload.default_accounts = merged;
      }
      if (Object.keys(payload).length === 0) throw new Error("provide at least one field to update");
      return api(c, "/api/datev-settings", "PATCH", payload);
    },
  },
  {
    name: "list_bank_booking_rules",
    description: "List prioritized bank booking rules (Kontierungsregeln für Bankumsätze) of the active company, ordered by priority ascending.",
    inputSchema: { type: "object", properties: {
      active: { ...bool, description: "optional filter: true = active only, false = inactive only" },
      direction: { type: "string", enum: ["any", "in", "out"] },
    } },
    run: async (c, a) => {
      const rows = (await api(c, "/api/bank-booking-rules") as Args[])
        .filter((r) =>
          (a.active == null || Boolean(r.active) === Boolean(a.active))
          && (!a.direction || r.direction === a.direction));
      return rows.map(bookingRuleOut);
    },
  },
  {
    name: "save_bank_booking_rule",
    description: "Create a bank booking rule (omit id) or update an existing rule (with id). Rules match imported bank transactions by priority (lower = first). Conditions are combined with AND; partner_match_mode can be contains or regex. Action sets contra_account, optional bu_key (e.g. 9), optional customer_id, and optional booking_text_template (max 60 chars, supports {partner}, {reference}, {month}, {date}).",
    inputSchema: { type: "object", properties: {
      id: { ...int, description: "omit to create; set to update an existing rule" },
      priority: { ...int, description: "lower number runs first (default 100)" },
      name: { type: "string", description: "descriptive rule label (e.g. Miete Pontarius)" },
      partner_name_pattern: { type: "string", description: "partner name substring/list or regex (depending on partner_match_mode)" },
      partner_match_mode: { type: "string", enum: ["contains", "regex"] },
      partner_iban: { type: "string", description: "optional partner IBAN filter" },
      payment_reference_pattern: { type: "string", description: "optional payment reference filter (substring or /regex/)" },
      transaction_type: { type: "string", description: "optional bank transaction type filter (e.g. Direct Debit, Credit Transfer)" },
      direction: { type: "string", enum: ["any", "in", "out"], description: "in = Zufluss (>0), out = Abfluss (<0), any = both" },
      contra_account: { type: "string", description: "target Gegenkonto (e.g. 4210, 4920, 70802, 1800, 1890, 2709, 10001)" },
      bu_key: { type: "string", description: "optional DATEV BU key (e.g. 9 for 19% Vorsteuer)" },
      customer_id: { ...int, description: "optional linked contact/company id (pass null to clear)" },
      company_id: { ...int, description: "alias for customer_id (linked contact id)" },
      booking_text_template: { type: "string", description: "optional Buchungstext template (max 60 chars)" },
      active: { ...bool, description: "default true" },
    } },
    run: async (c, a) => {
      const payload: Args = pick(BOOKING_RULE, a);
      if ("company_id" in a && !("customer_id" in a)) payload.customer_id = a.company_id;
      if ("active" in a) payload.active = a.active ? 1 : 0;
      const r = a.id == null
        ? await api(c, "/api/bank-booking-rules", "POST", payload)
        : await api(c, `/api/bank-booking-rules/${a.id}`, "PATCH", payload);
      return bookingRuleOut(r);
    },
  },
  {
    name: "delete_bank_booking_rule",
    description: "Delete a bank booking rule by id.",
    inputSchema: { type: "object", required: ["id"], properties: { id: int } },
    run: async (c, a) => {
      if (!Number.isInteger(a.id)) throw new Error("id must be an integer");
      await api(c, `/api/bank-booking-rules/${a.id}`, "DELETE");
      return { deleted: true, id: a.id };
    },
  },
  {
    name: "import_bank_csv",
    description: "Import a bank statement CSV (e.g. N26 export) into Clankbook and return the rule-matched booking preview plus inflow/outflow/net control totals. Provide either file_path (absolute path to local CSV) or csv_content (raw CSV text). Already imported transactions are deduplicated automatically.",
    inputSchema: { type: "object", properties: {
      file_path: { type: "string", description: "absolute path to a local N26 bank statement CSV file" },
      csv_content: { type: "string", description: "raw CSV text (alternative to file_path)" },
    } },
    run: async (c, a) => {
      let csv: string;
      if (typeof a.file_path === "string" && a.file_path.trim()) {
        if (!isAbsolute(a.file_path)) throw new Error("file_path must be an absolute path");
        csv = await readFile(a.file_path, "utf8");
      } else if (typeof a.csv_content === "string" && a.csv_content.trim()) {
        csv = a.csv_content;
      } else {
        throw new Error("provide file_path or csv_content");
      }
      return api(c, "/api/bank-transactions/import-csv", "POST", { csv });
    },
  },
  {
    name: "list_bank_transactions",
    description: "List imported bank statement transactions for a period (YYYY-MM, YYYY-Q1..Q4, YYYY) or explicit date_from/date_to range, newest first, including any manual datev_account / datev_bu_key overrides.",
    inputSchema: { type: "object", properties: {
      period: { type: "string", description: "2026-10 (month), 2026-Q3 (quarter) or 2026 (year)" },
      date_from: day,
      date_to: day,
    } },
    run: async (c, a) => {
      let from = a.date_from as string | undefined;
      let to = a.date_to as string | undefined;
      if (typeof a.period === "string" && a.period.trim()) {
        const s = a.period.trim();
        const mm = s.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
        const mq = s.match(/^(\d{4})-Q([1-4])$/);
        const my = s.match(/^(\d{4})$/);
        if (mm) {
          const y = Number(mm[1]), m = Number(mm[2]);
          const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
          from = `${y}-${mm[2]}-01`;
          to = `${y}-${mm[2]}-${String(last).padStart(2, "0")}`;
        } else if (mq) {
          const y = Number(mq[1]), q = Number(mq[2]);
          const sm = (q - 1) * 3 + 1, em = q * 3;
          const last = new Date(Date.UTC(y, em, 0)).getUTCDate();
          from = `${y}-${String(sm).padStart(2, "0")}-01`;
          to = `${y}-${String(em).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
        } else if (my) {
          from = `${my[1]}-01-01`;
          to = `${my[1]}-12-31`;
        } else {
          throw new Error("period must be YYYY-MM, YYYY-Q1..Q4, or YYYY");
        }
      }
      if (!from || !to || !ISO_DAY.test(from) || !ISO_DAY.test(to)) {
        throw new Error("provide period (YYYY-MM / YYYY-Q1 / YYYY) or date_from and date_to (YYYY-MM-DD)");
      }
      return api(c, `/api/bank-transactions?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    },
  },
  {
    name: "update_bank_transaction",
    description: "Manually assign or clear the DATEV contra account (datev_account) and optional BU key (datev_bu_key) on an imported bank transaction by id (e.g. 1590 for clearing or 4210 with BU 9).",
    inputSchema: { type: "object", required: ["id"], properties: {
      id: int,
      datev_account: { type: "string", description: "4-9 digit DATEV account (pass empty string or null to clear back to auto-matching)" },
      datev_bu_key: { type: "string", description: "1-3 digit DATEV BU key (pass empty string or null to clear)" },
    } },
    run: async (c, a) => {
      if (!Number.isInteger(a.id)) throw new Error("id must be an integer");
      const payload: Args = {};
      if ("datev_account" in a) payload.datev_account = a.datev_account;
      if ("datev_bu_key" in a) payload.datev_bu_key = a.datev_bu_key;
      if (Object.keys(payload).length === 0) throw new Error("provide datev_account and/or datev_bu_key");
      return api(c, `/api/bank-transactions/${a.id}`, "PATCH", payload);
    },
  },
  {
    name: "preview_datev",
    description: "Run pre-export DATEV validation and compute control totals (Kontrollsumme: total debit/credit, bank inflows/outflows/net, unmatched rows, blocking errors and warnings) for a month (YYYY-MM), quarter (YYYY-Q1) or year (YYYY) without writing a file.",
    inputSchema: { type: "object", required: ["period"], properties: {
      period: { type: "string", description: "2026-10 (month), 2026-Q3 (quarter) or 2026 (year)" },
    } },
    run: async (c, a) => {
      if (typeof a.period !== "string" || !a.period.trim()) throw new Error("period is required");
      return api(c, `/api/reports/datev-preview?period=${encodeURIComponent(a.period.trim())}`);
    },
  },
  {
    name: "export_datev",
    description: "Export the DATEV Buchungsstapel (EXTF v700 CSV for the tax advisor: outgoing and incoming invoices plus bank transactions) of one month, quarter or year. Needs the reports permission and the DATEV consultant and client number in the settings. Saves the CP1252 file into directory as EXTF_Buchungsstapel_<period>.csv, replacing an earlier export of the same period, and returns control totals and any pre-export warnings.",
    inputSchema: { type: "object", required: ["period", "directory"], properties: {
      period: { type: "string", description: "2026-10 (month), 2026-Q3 (quarter) or 2026 (year)" },
      directory: { type: "string", description: "absolute path of the folder to save into" },
    } },
    run: async (c, a) => {
      if (typeof a.directory !== "string" || !isAbsolute(a.directory)) throw new Error("directory must be an absolute path");
      const l = await api(c, "/api/reports/datev-link", "POST", { period: a.period });
      if (!l.bookings) return { exported: false, period: l.period ?? a.period, from: l.from, to: l.to, reason: "no bookings in this period", summary: l.summary, warnings: l.warnings };
      if (typeof l.path !== "string" || !l.path.startsWith("/") || l.path.startsWith("//")) throw new Error("invalid export path");
      const file = safeFileInDir(a.directory, l.file_name);
      // The link is signed for this export and short-lived; it needs no token.
      const res = await fetch(c.url + l.path, { redirect: "error", signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`download failed: ${res.status}`);
      await writeFile(file, Buffer.from(await res.arrayBuffer())); // the bytes as sent: Windows-1252, as DATEV expects
      return { exported: true, file, period: l.period ?? a.period, from: l.from, to: l.to, bookings: l.bookings, summary: l.summary, warnings: l.warnings };
    },
  },
  {
    name: "list_projects",
    description: "List projects of the active company (use to resolve project_id, customer_id and hourly_rate_cents when booking time). Optional filters; hourly_rate_cents and budget_cents are included only when the token owner has finance access.",
    inputSchema: { type: "object", properties: {
      query: { type: "string", description: "substring of project name, project_number or description" },
      customer_id: int,
      status: { type: "string", description: "exact project status, e.g. active, completed, archived" },
      active: { ...bool, description: "true = status active only, false = non-active only" },
    } },
    run: async (c, a) => {
      const q = norm(a.query);
      return (await api(c, "/api/projects") as Args[])
        .filter((r) =>
          (!q || [r.name, r.project_number, r.description].some((v) => norm(v).includes(q)))
          && (a.customer_id == null || r.customer_id === a.customer_id)
          && (!a.status || norm(r.status) === norm(a.status))
          && (a.active == null || (norm(r.status) === "active") === Boolean(a.active)))
        .map(project);
    },
  },
  {
    name: "list_time_entries",
    description: "Search and filter time entries (Stundenbuchungen) of the active company, newest first. Members without team_time grant see only their own entries. Returns summary totals (total, total_minutes, total_hours, billable_minutes, billable_hours) plus up to 200 matching rows.",
    inputSchema: { type: "object", properties: {
      project_id: int,
      customer_id: int,
      date_from: day,
      date_to: day,
      billable: bool,
      billed: { ...bool, description: "true = already linked to an invoice, false = unbilled" },
      query: { type: "string", description: "substring of description" },
    } },
    run: async (c, a) => {
      const q = norm(a.query);
      const rows = (await api(c, "/api/time-entries") as Args[]).filter((r) =>
        (a.project_id == null || r.project_id === a.project_id)
        && (a.customer_id == null || r.customer_id === a.customer_id)
        && (!a.date_from || r.entry_date >= a.date_from)
        && (!a.date_to || r.entry_date <= a.date_to)
        && (a.billable == null || Boolean(r.billable) === Boolean(a.billable))
        && (a.billed == null || Boolean(r.billed) === Boolean(a.billed))
        && (!q || norm(r.description).includes(q)));
      const total_minutes = rows.reduce((s, r) => s + Number(r.duration_minutes ?? 0), 0);
      const billable_minutes = rows.reduce((s, r) => s + (r.billable ? Number(r.duration_minutes ?? 0) : 0), 0);
      return {
        total: rows.length,
        total_minutes,
        total_hours: round2(total_minutes / 60),
        billable_minutes,
        billable_hours: round2(billable_minutes / 60),
        entries: rows.slice(0, 200).map(timeEntry),
      };
    },
  },
  {
    name: "add_time_entry",
    description: "Book a time entry (Stundenbuchung) for the token owner. Provide duration_minutes, hours (e.g. 1.5), or started_at + ended_at (ISO timestamp or HH:MM). If project_id is set and customer_id is omitted, customer_id is filled from the project. Refuses and returns duplicate_of when an entry with the same date, project, duration and description already exists; pass allow_duplicate to book anyway.",
    inputSchema: { type: "object", required: ["entry_date"], properties: {
      entry_date: day,
      project_id: int,
      customer_id: int,
      duration_minutes: { ...int, description: "non-negative integer minutes (alternative to hours or started_at/ended_at)" },
      hours: { ...num, description: "decimal hours, e.g. 1.5 -> 90 minutes" },
      started_at: { type: "string", description: "HH:MM or ISO timestamp" },
      ended_at: { type: "string", description: "HH:MM or ISO timestamp" },
      description: str,
      billable: { ...bool, description: "default true" },
      allow_duplicate: bool,
    } },
    run: async (c, a) => {
      const payload = buildTimePayload(a, true);
      if (payload.billable === undefined) payload.billable = 1;
      if (payload.project_id != null && payload.customer_id === undefined) {
        const p = (await api(c, "/api/projects") as Args[]).find((x) => x.id === payload.project_id);
        if (p?.customer_id != null) payload.customer_id = p.customer_id;
      }
      if (!a.allow_duplicate) {
        const dup = (await api(c, "/api/time-entries") as Args[]).filter((r) => sameTimeEntry(payload, r));
        if (dup.length) return { created: false, duplicate_of: dup.map(timeEntry) };
      }
      const row = await api(c, "/api/time-entries", "POST", payload);
      return { created: true, entry: timeEntry(row) };
    },
  },
  {
    name: "update_time_entry",
    description: "Update fields of an existing time entry by id. Fails with 409 locked if the entry is approved, billed on an invoice, or a read-only subcontractor mirror.",
    inputSchema: { type: "object", required: ["id"], properties: {
      id: int,
      entry_date: day,
      // Scalar JSON Schema types (no ["integer", "null"] unions) so strict clients like
      // Google Gemini / Antigravity and OpenAI accept every tool schema; null still clears at runtime.
      project_id: { ...int, description: "project id (pass null to clear)" },
      customer_id: { ...int, description: "customer id (pass null to clear)" },
      duration_minutes: int,
      hours: num,
      started_at: { type: "string", description: "HH:MM (with entry_date) or ISO timestamp (pass null to clear)" },
      ended_at: { type: "string", description: "HH:MM (with entry_date) or ISO timestamp (pass null to clear)" },
      description: { type: "string", description: "entry description (pass null to clear)" },
      billable: bool,
    } },
    run: async (c, a) => {
      if (!Number.isInteger(a.id)) throw new Error("id must be an integer");
      const payload = buildTimePayload(a, false);
      if (Object.keys(payload).length === 0) throw new Error("provide at least one field to update");
      const row = await api(c, `/api/time-entries/${a.id}`, "PATCH", payload);
      return { entry: timeEntry(row) };
    },
  },
  {
    name: "delete_time_entry",
    description: "Delete a time entry by id. Fails with 409 locked if the entry is approved, billed on an invoice, or a read-only subcontractor mirror.",
    inputSchema: { type: "object", required: ["id"], properties: { id: int } },
    run: async (c, a) => {
      if (!Number.isInteger(a.id)) throw new Error("id must be an integer");
      await api(c, `/api/time-entries/${a.id}`, "DELETE");
      return { deleted: true, id: a.id };
    },
  },
];

// --- JSON-RPC ---

// One request -> its response; notifications (no id) get none.
export async function handle(cfg: () => Cfg, msg: Args): Promise<Args | undefined> {
  if (msg.id === undefined) return undefined;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    // ponytail: echoes the client's protocol version; tools/list + tools/call have the same shape in every revision so far.
    case "initialize": return reply({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "clankbook", version: "1" } });
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case "tools/call":
      try {
        const tool = TOOLS.find((t) => t.name === msg.params?.name);
        if (!tool) throw new Error(`unknown tool: ${msg.params?.name}`);
        return reply({ content: [{ type: "text", text: JSON.stringify(await tool.run(cfg(), msg.params.arguments ?? {})) }] });
      } catch (e) {
        return reply({ content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    default: return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } };
  }
}

const isMain =
  ("main" in import.meta && Boolean((import.meta as { main?: boolean }).main)) ||
  (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let out: Args | undefined;
    try {
      out = await handle(config, JSON.parse(line));
    } catch {
      out = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } };
    }
    if (out) process.stdout.write(JSON.stringify(out) + "\n"); // stdout carries only protocol messages
  }
}
