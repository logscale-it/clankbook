import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type Cfg } from "../mcp";

type ProjectRow = {
  id: number;
  customer_id: number | null;
  project_number: string | null;
  name: string;
  description: string | null;
  status: string;
  hourly_rate_cents?: number | null;
  budget_minutes?: number | null;
  budget_cents?: number | null;
  starts_on: string | null;
  ends_on: string | null;
};

type TimeRow = {
  id: number;
  entry_date: string;
  project_id: number | null;
  customer_id: number | null;
  started_at: string | null;
  ended_at: string | null;
  duration_minutes: number | null;
  description: string | null;
  billable: number;
  billed: boolean;
  approved_at: string | null;
  source_entry_id: number | null;
};

let projects: ProjectRow[] = [];
let entries: TimeRow[] = [];
let incomingInvoices: Record<string, any>[] = [];
let companiesList: Record<string, any>[] = [];
let datevSettings: Record<string, any> = {};
let bookingRules: Record<string, any>[] = [];
let nextId = 100;

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (req.method === "GET" && pathname === "/api/reports/datev-download/signed-tok") {
      return new Response('"EXTF";700;21;"Buchungsstapel";13;\r\n"Umsatz"\r\n833,00;"H";"EUR";;;;1200;4210;"9";0610;"";;;"Miete"\r\n', {
        headers: { "content-type": "text/csv; charset=windows-1252" },
      });
    }
    if (req.headers.get("authorization") !== "Bearer bk.test-token") {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    if (req.method === "GET" && pathname === "/api/projects") {
      return Response.json(projects);
    }
    if (req.method === "GET" && pathname === "/api/incoming-invoices") {
      return Response.json(incomingInvoices);
    }
    const incMatch = pathname.match(/^\/api\/incoming-invoices\/(\d+)$/);
    if (incMatch && req.method === "PATCH") {
      const id = Number(incMatch[1]);
      const idx = incomingInvoices.findIndex((i) => i.id === id);
      if (idx === -1) return Response.json({ error: "not_found" }, { status: 404 });
      const b = (await req.json()) as Record<string, any>;
      const updated = { ...incomingInvoices[idx], ...b };
      updated.gross_cents = (updated.net_cents ?? 0) + (updated.tax_cents ?? 0);
      if (updated.status === "offen") updated.paid_date = null;
      incomingInvoices[idx] = updated;
      return Response.json(updated);
    }
    if (req.method === "GET" && pathname === "/api/customers") {
      return Response.json(companiesList);
    }
    if (req.method === "POST" && pathname === "/api/customers") {
      const b = (await req.json()) as Record<string, any>;
      const row = { id: ++nextId, type: "kunde", country_code: "DE", ...b, default_bu_key: b.default_bu_key ?? b.datev_bu_key ?? null };
      companiesList.push(row);
      return Response.json(row, { status: 201 });
    }
    if (req.method === "GET" && pathname === "/api/datev-settings") {
      return Response.json(datevSettings);
    }
    if (req.method === "PATCH" && pathname === "/api/datev-settings") {
      const b = (await req.json()) as Record<string, any>;
      datevSettings = {
        ...datevSettings,
        ...(b.consultant_number != null ? { datev_consultant_number: b.consultant_number } : {}),
        ...(b.client_number != null ? { datev_client_number: b.client_number } : {}),
        ...(b.account_length != null ? { datev_account_length: b.account_length } : {}),
        ...(b.tax_method != null ? { datev_tax_method: b.tax_method } : {}),
        ...(b.default_accounts != null ? { default_accounts: b.default_accounts } : {}),
      };
      return Response.json(datevSettings);
    }
    if (req.method === "GET" && pathname === "/api/bank-booking-rules") {
      return Response.json(bookingRules);
    }
    if (req.method === "POST" && pathname === "/api/bank-booking-rules") {
      const b = (await req.json()) as Record<string, any>;
      const row = { id: ++nextId, priority: 100, active: 1, ...b };
      bookingRules.push(row);
      return Response.json(row, { status: 201 });
    }
    const ruleMatch = pathname.match(/^\/api\/bank-booking-rules\/(\d+)$/);
    if (ruleMatch) {
      const id = Number(ruleMatch[1]);
      const idx = bookingRules.findIndex((r) => r.id === id);
      if (idx === -1) return Response.json({ error: "not_found" }, { status: 404 });
      if (req.method === "PATCH") {
        const b = (await req.json()) as Record<string, any>;
        bookingRules[idx] = { ...bookingRules[idx], ...b };
        return Response.json(bookingRules[idx]);
      }
      if (req.method === "DELETE") {
        bookingRules.splice(idx, 1);
        return Response.json({ ok: true });
      }
    }
    if (req.method === "POST" && pathname === "/api/bank-transactions/import-csv") {
      const b = (await req.json()) as Record<string, any>;
      return Response.json({
        imported: 1, duplicates: 0, total: 1, matched: 1, unmatched: 0, skipped: 0,
        summary: { inflow_cents: 0, outflow_cents: 83300, net_cents: -83300 },
        transactions: [{ id: 1, booking_date: "2026-10-06", partner_name: "Pontarius", contra_account: "4210", bu_key: "9", matched: true, raw_len: String(b.csv ?? "").length }],
      });
    }
    if (req.method === "GET" && pathname === "/api/bank-transactions") {
      return Response.json([
        { id: 1, booking_date: "2026-10-06", partner_name: "Pontarius", amount_cents: -83300, datev_account: null, datev_bu_key: null },
      ]);
    }
    const bankTxMatch = pathname.match(/^\/api\/bank-transactions\/(\d+)$/);
    if (bankTxMatch && req.method === "PATCH") {
      const b = (await req.json()) as Record<string, any>;
      return Response.json({ id: Number(bankTxMatch[1]), datev_account: b.datev_account || null, datev_bu_key: b.datev_bu_key || null });
    }
    if (req.method === "GET" && pathname === "/api/reports/datev-preview") {
      const period = new URL(req.url).searchParams.get("period") ?? "2026-10";
      return Response.json({
        period,
        from: "2026-10-01",
        to: "2026-10-31",
        file_name: `EXTF_Buchungsstapel_${period}.csv`,
        bookings: [{ grossCents: -83300, kind: "bank", contraAccount: "4210", buKey: "9" }],
        validation: { valid: true, errors: [], warnings: [], summary: { totalBookings: 1, bankCount: 1, bankInflowCents: 0, bankOutflowCents: 83300, bankNetCents: -83300 } },
        summary: { totalBookings: 1, bankCount: 1, bankInflowCents: 0, bankOutflowCents: 83300, bankNetCents: -83300 },
      });
    }
    if (req.method === "POST" && pathname === "/api/reports/datev-link") {
      const b = (await req.json()) as Record<string, any>;
      return Response.json({
        period: b.period,
        from: "2026-10-01",
        to: "2026-10-31",
        bookings: 1,
        file_name: `EXTF_Buchungsstapel_${b.period}.csv`,
        path: "/api/reports/datev-download/signed-tok",
        summary: { totalBookings: 1, bankCount: 1, bankInflowCents: 0, bankOutflowCents: 83300, bankNetCents: -83300 },
        warnings: [],
      });
    }
    if (req.method === "GET" && pathname === "/api/time-entries") {
      return Response.json(entries);
    }
    if (req.method === "POST" && pathname === "/api/time-entries") {
      const b = (await req.json()) as Record<string, any>;
      const row: TimeRow = {
        id: ++nextId,
        entry_date: b.entry_date,
        project_id: b.project_id ?? null,
        customer_id: b.customer_id ?? null,
        started_at: b.started_at ?? null,
        ended_at: b.ended_at ?? null,
        duration_minutes: b.duration_minutes ?? null,
        description: b.description ?? null,
        billable: b.billable ?? 1,
        billed: false,
        approved_at: null,
        source_entry_id: null,
      };
      entries = [row, ...entries];
      return Response.json(row, { status: 201 });
    }
    const match = pathname.match(/^\/api\/time-entries\/(\d+)$/);
    if (match) {
      const id = Number(match[1]);
      const idx = entries.findIndex((e) => e.id === id);
      if (idx === -1) return Response.json({ error: "not_found" }, { status: 404 });
      const cur = entries[idx];
      if (cur.approved_at != null || cur.source_entry_id != null || cur.billed) {
        return Response.json({ error: "locked" }, { status: 409 });
      }
      if (req.method === "PATCH") {
        const b = (await req.json()) as Record<string, any>;
        entries[idx] = { ...cur, ...b };
        return Response.json(entries[idx]);
      }
      if (req.method === "DELETE") {
        entries.splice(idx, 1);
        return Response.json({ ok: true });
      }
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  },
});

afterAll(() => server.stop(true));

const cfg: Cfg = { url: server.url.href.replace(/\/$/, ""), token: "bk.test-token" };
const rpc = (method: string, params?: unknown) =>
  handle(() => cfg, { jsonrpc: "2.0", id: 1, method, params });

async function callTool(name: string, args: Record<string, unknown>): Promise<[boolean, any]> {
  const res = await rpc("tools/call", { name, arguments: args });
  const text = res!.result.content[0].text;
  return res!.result.isError ? [false, text] : [true, JSON.parse(text)];
}

beforeEach(() => {
  nextId = 100;
  incomingInvoices = [
    {
      id: 50,
      invoice_number: "AWS-1",
      invoice_date: "2026-10-02",
      supplier_id: 20,
      net_cents: 10000,
      tax_cents: 0,
      gross_cents: 10000,
      status: "offen",
      paid_date: null,
      notes: "USD estimate",
      datev_account: null,
      datev_bu_key: null,
      s3_key: null,
    },
  ];
  companiesList = [];
  datevSettings = {
    datev_consultant_number: "419110",
    datev_client_number: "10427",
    datev_skr: "03",
    datev_account_length: 4,
    datev_fiscal_year_start: "01-01",
    datev_tax_method: "soll",
    default_accounts: { bank: "1200" },
  };
  bookingRules = [];
  projects = [
    {
      id: 1,
      customer_id: 10,
      project_number: "P-01",
      name: "Clankbook Frontend",
      description: "Svelte 5 App",
      status: "active",
      hourly_rate_cents: 12000,
      budget_minutes: 6000,
      budget_cents: 1200000,
      starts_on: "2026-01-01",
      ends_on: null,
    },
    {
      id: 2,
      customer_id: 20,
      project_number: "P-02",
      name: "Legacy Migration",
      description: "Completed SQLite move",
      status: "completed",
      starts_on: "2025-01-01",
      ends_on: "2025-12-31",
    },
  ];
  entries = [
    {
      id: 10,
      entry_date: "2026-06-10",
      project_id: 1,
      customer_id: 10,
      started_at: "2026-06-10T09:00:00",
      ended_at: "2026-06-10T11:30:00",
      duration_minutes: 150,
      description: "MCP Stundenbuchung",
      billable: 1,
      billed: false,
      approved_at: null,
      source_entry_id: null,
    },
    {
      id: 11,
      entry_date: "2026-06-05",
      project_id: 1,
      customer_id: 10,
      started_at: null,
      ended_at: null,
      duration_minutes: 60,
      description: "Internes Daily",
      billable: 0,
      billed: false,
      approved_at: null,
      source_entry_id: null,
    },
    {
      id: 12,
      entry_date: "2026-05-20",
      project_id: 2,
      customer_id: 20,
      started_at: null,
      ended_at: null,
      duration_minutes: 120,
      description: "Abgerechnete Migration",
      billable: 1,
      billed: true,
      approved_at: "2026-05-31T18:00:00Z",
      source_entry_id: null,
    },
  ];
});

describe("MCP time-tracking tools", () => {
  test("tools/list advertises all invoice, company, DATEV and time-tracking tools", async () => {
    const res = await rpc("tools/list");
    const names = res!.result.tools.map((t: any) => t.name);
    expect(names).toEqual([
      "find_invoices",
      "add_invoice",
      "update_invoice",
      "attach_document",
      "list_companies",
      "save_company",
      "get_datev_settings",
      "save_datev_settings",
      "list_bank_booking_rules",
      "save_bank_booking_rule",
      "delete_bank_booking_rule",
      "import_bank_csv",
      "list_bank_transactions",
      "update_bank_transaction",
      "preview_datev",
      "export_datev",
      "list_projects",
      "list_time_entries",
      "add_time_entry",
      "update_time_entry",
      "delete_time_entry",
    ]);
    // Strict MCP clients (Google Gemini / Antigravity, OpenAI) require scalar JSON Schema
    // `type` strings rather than union arrays like ["integer", "null"].
    for (const tool of res!.result.tools) {
      expect(typeof tool.inputSchema.type).toBe("string");
      for (const prop of Object.values(tool.inputSchema.properties ?? {}) as any[]) {
        expect(typeof prop.type).toBe("string");
      }
    }
  });

  test("list_projects filters by query, customer_id, status and active flag", async () => {
    const [ok1, active] = await callTool("list_projects", { active: true });
    expect(ok1).toBe(true);
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: 1, name: "Clankbook Frontend", hourly_rate_cents: 12000 });

    const [ok2, archived] = await callTool("list_projects", { active: false });
    expect(ok2).toBe(true);
    expect(archived.map((p: any) => p.id)).toEqual([2]);
    expect("hourly_rate_cents" in archived[0]).toBe(false);

    const [ok3, byQuery] = await callTool("list_projects", { query: "sqlite" });
    expect(ok3).toBe(true);
    expect(byQuery.map((p: any) => p.id)).toEqual([2]);

    const [ok4, byCust] = await callTool("list_projects", { customer_id: 10, status: "active" });
    expect(ok4).toBe(true);
    expect(byCust.map((p: any) => p.id)).toEqual([1]);
  });

  test("list_time_entries filters and calculates totals accurately", async () => {
    const [okAll, all] = await callTool("list_time_entries", {});
    expect(okAll).toBe(true);
    expect(all).toMatchObject({
      total: 3,
      total_minutes: 330,
      total_hours: 5.5,
      billable_minutes: 270,
      billable_hours: 4.5,
    });
    expect(all.entries.find((e: any) => e.id === 12)).toMatchObject({
      billed: true,
      approved: true,
      locked: true,
    });

    const [okFiltered, filtered] = await callTool("list_time_entries", {
      project_id: 1,
      date_from: "2026-06-01",
      date_to: "2026-06-30",
      billable: true,
      billed: false,
      query: "stunden",
    });
    expect(okFiltered).toBe(true);
    expect(filtered).toMatchObject({ total: 1, total_minutes: 150, total_hours: 2.5 });
    expect(filtered.entries[0].id).toBe(10);

    const [okBilled, billed] = await callTool("list_time_entries", { billed: true });
    expect(okBilled).toBe(true);
    expect(billed.entries.map((e: any) => e.id)).toEqual([12]);
  });

  test("add_time_entry converts hours, auto-fills customer_id, supports HH:MM and guards duplicates", async () => {
    const [ok1, created] = await callTool("add_time_entry", {
      entry_date: "2026-06-12",
      project_id: 1,
      hours: 1.5,
      description: "API Integration",
    });
    expect(ok1).toBe(true);
    expect(created).toMatchObject({
      created: true,
      entry: {
        entry_date: "2026-06-12",
        project_id: 1,
        customer_id: 10,
        duration_minutes: 90,
        hours: 1.5,
        billable: true,
      },
    });

    // Duplicate refused unless allow_duplicate is set.
    const [okDup, dup] = await callTool("add_time_entry", {
      entry_date: "2026-06-12",
      project_id: 1,
      duration_minutes: 90,
      description: " api integration ",
    });
    expect(okDup).toBe(true);
    expect(dup.created).toBe(false);
    expect(dup.duplicate_of).toHaveLength(1);

    const [okAllow, forced] = await callTool("add_time_entry", {
      entry_date: "2026-06-12",
      project_id: 1,
      duration_minutes: 90,
      description: "API Integration",
      allow_duplicate: true,
    });
    expect(okAllow).toBe(true);
    expect(forced.created).toBe(true);

    // HH:MM start/end computes duration_minutes automatically.
    const [okRange, ranged] = await callTool("add_time_entry", {
      entry_date: "2026-06-13",
      started_at: "08:15",
      ended_at: "10:00",
      description: "Workshop",
      billable: false,
    });
    expect(okRange).toBe(true);
    expect(ranged.entry).toMatchObject({
      started_at: "2026-06-13T08:15:00",
      ended_at: "2026-06-13T10:00:00",
      duration_minutes: 105,
      hours: 1.75,
      billable: false,
    });

    // Validation errors return isError: true.
    expect((await callTool("add_time_entry", { entry_date: "13.06.2026", hours: 1 }))[0]).toBe(false);
    expect((await callTool("add_time_entry", { entry_date: "2026-06-13" }))[0]).toBe(false);
    expect((await callTool("add_time_entry", { entry_date: "2026-06-13", started_at: "12:00", ended_at: "10:00" }))[0]).toBe(false);
  });

  test("update_time_entry and delete_time_entry work on open entries and respect locked entries", async () => {
    const [okUpd, upd] = await callTool("update_time_entry", {
      id: 10,
      hours: 3,
      description: "MCP Stundenbuchung + Tests",
      billable: false,
    });
    expect(okUpd).toBe(true);
    expect(upd.entry).toMatchObject({
      id: 10,
      duration_minutes: 180,
      hours: 3,
      description: "MCP Stundenbuchung + Tests",
      billable: false,
    });

    // Empty update rejected client-side.
    expect((await callTool("update_time_entry", { id: 10 }))[0]).toBe(false);

    // Locked (billed/approved) entry returns 409 error.
    const [okLockedPatch, errPatch] = await callTool("update_time_entry", { id: 12, hours: 1 });
    expect(okLockedPatch).toBe(false);
    expect(errPatch).toContain("409 locked");

    const [okLockedDel, errDel] = await callTool("delete_time_entry", { id: 12 });
    expect(okLockedDel).toBe(false);
    expect(errDel).toContain("409 locked");

    // Unlocked entry deletes cleanly.
    const [okDel, del] = await callTool("delete_time_entry", { id: 11 });
    expect(okDel).toBe(true);
    expect(del).toEqual({ deleted: true, id: 11 });
    expect(entries.some((e) => e.id === 11)).toBe(false);
  });

  test("DATEV settings, bank_booking_rules, update_invoice, save_company, import_bank_csv & export_datev tools work", async () => {
    // update_invoice corrects USD->EUR amount and marks paid
    const [okInv, updInv] = await callTool("update_invoice", {
      id: 50,
      status: "bezahlt",
      paid_date: "2026-10-04",
      net_cents: 9245,
      tax_cents: 0,
      notes: "EUR nach Bankabbuchung",
      datev_account: "4940",
    });
    expect(okInv).toBe(true);
    expect(updInv.invoice).toMatchObject({ id: 50, status: "bezahlt", paid_date: "2026-10-04", net_cents: 9245, gross_cents: 9245, datev_account: "4940" });

    // save_company with default_contra_account & default_bu_key
    const [okCo, savedCo] = await callTool("save_company", {
      name: "Vodafone GmbH",
      type: "lieferant",
      default_contra_account: "4920",
      default_bu_key: "9",
    });
    expect(okCo).toBe(true);
    expect(savedCo).toMatchObject({ name: "Vodafone GmbH", default_contra_account: "4920", default_bu_key: "9" });

    // save_datev_settings merges default accounts cleanly
    const [okSet, setRes] = await callTool("save_datev_settings", {
      tax_method: "ist",
      receivables_account: "10001",
      clearing_account: "1590",
    });
    expect(okSet).toBe(true);
    expect(setRes.datev_tax_method).toBe("ist");
    expect(setRes.default_accounts).toMatchObject({ bank: "1200", receivables: "10001", clearing: "1590" });

    // bank_booking_rules CRUD
    const [okRule, rule] = await callTool("save_bank_booking_rule", {
      priority: 10,
      name: "Miete",
      partner_name_pattern: "Pontarius",
      direction: "out",
      contra_account: "4210",
      bu_key: "9",
      active: true,
    });
    expect(okRule).toBe(true);
    expect(rule).toMatchObject({ name: "Miete", contra_account: "4210", bu_key: "9", active: true });
    const [okList, rules] = await callTool("list_bank_booking_rules", { direction: "out" });
    expect(okList).toBe(true);
    expect(rules).toHaveLength(1);
    const [okDel] = await callTool("delete_bank_booking_rule", { id: rule.id });
    expect(okDel).toBe(true);

    // import_bank_csv with inline content
    const [okImp, imp] = await callTool("import_bank_csv", {
      csv_content: "Booking Date,Partner Name,Partner Iban,Type,Payment Reference,Account Name,Amount (EUR)\n2026-10-06,Pontarius,DE1,Direct Debit,Miete,Konto,-833.00\n",
    });
    expect(okImp).toBe(true);
    expect(imp).toMatchObject({ imported: 1, matched: 1, unmatched: 0 });

    // list_bank_transactions, update_bank_transaction & preview_datev
    const [okBankList, bankList] = await callTool("list_bank_transactions", { period: "2026-10" });
    expect(okBankList).toBe(true);
    expect(bankList).toHaveLength(1);
    const [okBankUpd, bankUpd] = await callTool("update_bank_transaction", { id: 1, datev_account: "1590", datev_bu_key: "" });
    expect(okBankUpd).toBe(true);
    expect(bankUpd).toEqual({ id: 1, datev_account: "1590", datev_bu_key: null });
    const [okPrev, prev] = await callTool("preview_datev", { period: "2026-10" });
    expect(okPrev).toBe(true);
    expect(prev).toMatchObject({ period: "2026-10", validation: { valid: true }, summary: { totalBookings: 1, bankNetCents: -83300 } });

    // export_datev downloads EXTF_Buchungsstapel_2026-10.csv into target folder
    const dir = await mkdtemp(join(tmpdir(), "cb-datev-"));
    try {
      const [okExp, exp] = await callTool("export_datev", { period: "2026-10", directory: dir });
      expect(okExp).toBe(true);
      expect(exp).toMatchObject({ exported: true, period: "2026-10", bookings: 1 });
      const content = await readFile(exp.file, "utf8");
      expect(content).toContain('"EXTF";700;21;"Buchungsstapel";13;');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("standalone stdio transport works over stdin/stdout with readline", async () => {
    const p = Bun.spawn(["bun", `${import.meta.dir}/../mcp.ts`], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", CLANKBOOK_URL: cfg.url, CLANKBOOK_TOKEN: cfg.token },
    });
    const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    const note = JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" });
    const list = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    p.stdin.write(`${init}\r\n${note}\nnot-json\n${list}\n`);
    p.stdin.end();
    const lines = (await new Response(p.stdout).text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
    expect(lines.map((m: any) => m.id)).toEqual([1, null, 2]);
    expect(lines[0].result.serverInfo.name).toBe("clankbook");
    expect(lines[1].error.code).toBe(-32700);
    expect(lines[2].result.tools).toHaveLength(21);
  });
});
