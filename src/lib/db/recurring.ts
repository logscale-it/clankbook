import { api, cloud } from "$lib/cloud";
import { getDb } from "./connection";
import {
  createInvoice,
  getInvoiceById,
  updateInvoiceStatus,
} from "./invoices";
import { createInvoiceItem, listByInvoice } from "./invoice-items";
import { getCustomerById } from "./customers";
import { getCompanyById } from "./companies";
import {
  createIncomingInvoice,
  getIncomingInvoiceById,
} from "./incoming-invoices";
import {
  getInvoiceSettings,
  getOrganizationSettings,
  saveInvoiceSettings,
} from "./settings";
import { generateInvoiceNumber } from "../invoice-number";
import { advance, addDays, type Frequency } from "../recurrence";
import { sendInvoiceMail, smtpConfig } from "$lib/mail";
import { translationsFor, type Locale } from "$lib/i18n";
import type { LegalCountry } from "$lib/legal";
import type { RecurringEntry } from "./types";

// The `payload` JSON for a schedule is the snapshot of an existing entry's
// create-arguments. Run-specific fields (dates, fresh invoice number, status)
// are filled by the generator at materialisation time, so the snapshot is
// intentionally date-agnostic — we keep whatever date the source had and
// overwrite it on every run.
type InvoicePayload = {
  invoice: Record<string, unknown>;
  items: Record<string, unknown>[];
};
type IncomingPayload = Record<string, unknown>;

export type NewRecurring = {
  company_id: number;
  kind: "invoice" | "incoming";
  label: string;
  frequency: Frequency;
  interval_count: number;
  next_run_date: string;
  end_date: string | null;
  auto_send?: number;
  send_to?: string | null;
  payload: InvoicePayload | IncomingPayload;
};

export async function createRecurring(data: NewRecurring): Promise<number> {
  if (cloud()) {
    // The server scopes to the active company and validates the payload against it.
    const { company_id: _, ...body } = data;
    return (await api<{ id: number }>("/api/recurring", "POST", body)).id;
  }
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO recurring_entries
       (company_id, kind, label, frequency, interval_count, next_run_date, end_date, auto_send, send_to, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      data.company_id,
      data.kind,
      data.label,
      data.frequency,
      data.interval_count,
      data.next_run_date,
      data.end_date,
      data.auto_send ? 1 : 0,
      data.send_to?.trim() || null,
      JSON.stringify(data.payload),
    ],
  );
  return result.lastInsertId!;
}

const EDITABLE = [
  "label",
  "frequency",
  "interval_count",
  "next_run_date",
  "end_date",
  "active",
  "auto_send",
  "send_to",
] as const;
export type RecurringPatch = Partial<
  Pick<RecurringEntry, (typeof EDITABLE)[number]>
>;

/** All schedules, next due first. Cloud: only the kinds the caller's grants show. */
export async function listRecurring(): Promise<RecurringEntry[]> {
  if (cloud()) {
    const rows = await api<(RecurringEntry & { payload: unknown })[]>(
      "/api/recurring",
    );
    return rows.map((r) => ({ ...r, payload: JSON.stringify(r.payload) }));
  }
  const db = await getDb();
  return db.select<RecurringEntry[]>(
    "SELECT * FROM recurring_entries ORDER BY next_run_date, id",
  );
}

export async function updateRecurring(
  id: number,
  patch: RecurringPatch,
): Promise<void> {
  if (cloud()) {
    await api(`/api/recurring/${id}`, "PATCH", patch);
    return;
  }
  // Column names only from EDITABLE, never from the patch object.
  const cols = EDITABLE.filter((c) => c in patch);
  if (!cols.length) return;
  const db = await getDb();
  await db.execute(
    `UPDATE recurring_entries SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")},
       updated_at = CURRENT_TIMESTAMP WHERE id = $${cols.length + 1}`,
    [...cols.map((c) => patch[c]), id],
  );
}

export async function deleteRecurring(id: number): Promise<void> {
  if (cloud()) {
    await api(`/api/recurring/${id}`, "DELETE");
    return;
  }
  const db = await getDb();
  await db.execute("DELETE FROM recurring_entries WHERE id = $1", [id]);
}

// --- snapshot builders: turn an existing entry into a reusable payload ---

export async function snapshotInvoice(
  invoiceId: number,
): Promise<{ label: string; payload: InvoicePayload }> {
  const inv = await getInvoiceById(invoiceId);
  if (!inv) throw new Error(`Invoice ${invoiceId} not found`);
  const { rows: items } = await listByInvoice(invoiceId);
  const invoice = {
    company_id: inv.company_id,
    customer_id: inv.customer_id,
    project_id: inv.project_id,
    currency: inv.currency,
    net_cents: inv.net_cents,
    tax_cents: inv.tax_cents,
    gross_cents: inv.gross_cents,
    service_period_start: inv.service_period_start,
    service_period_end: inv.service_period_end,
    issuer_name: inv.issuer_name,
    issuer_tax_number: inv.issuer_tax_number,
    issuer_vat_id: inv.issuer_vat_id,
    issuer_bank_account_holder: inv.issuer_bank_account_holder,
    issuer_bank_iban: inv.issuer_bank_iban,
    issuer_bank_bic: inv.issuer_bank_bic,
    issuer_bank_name: inv.issuer_bank_name,
    issuer_street: inv.issuer_street,
    issuer_postal_code: inv.issuer_postal_code,
    issuer_city: inv.issuer_city,
    issuer_country_code: inv.issuer_country_code,
    recipient_name: inv.recipient_name,
    recipient_street: inv.recipient_street,
    recipient_postal_code: inv.recipient_postal_code,
    recipient_city: inv.recipient_city,
    recipient_country_code: inv.recipient_country_code,
    notes: inv.notes,
    due_surcharge: inv.due_surcharge,
    language: inv.language,
    legal_country_code: inv.legal_country_code,
  };
  const itemPayload = items.map((it) => ({
    project_id: it.project_id,
    time_entry_id: it.time_entry_id,
    position: it.position,
    description: it.description,
    quantity: it.quantity,
    unit: it.unit,
    unit_price_net_cents: it.unit_price_net_cents,
    tax_rate: it.tax_rate,
    line_total_net_cents: it.line_total_net_cents,
  }));
  return {
    label: inv.invoice_number,
    payload: { invoice, items: itemPayload },
  };
}

export async function snapshotIncoming(
  incomingId: number,
): Promise<{ label: string; payload: IncomingPayload }> {
  const inc = await getIncomingInvoiceById(incomingId);
  if (!inc) throw new Error(`Incoming invoice ${incomingId} not found`);
  const payload: IncomingPayload = {
    company_id: inc.company_id,
    supplier_id: inc.supplier_id,
    invoice_number: inc.invoice_number,
    net_cents: inc.net_cents,
    tax_cents: inc.tax_cents,
    status: "offen",
    // Attachments are not duplicated across generated copies — a recurring
    // cost (rent, subscription) re-states the same amount, not the same PDF.
    file_name: null,
    file_type: null,
    s3_key: null,
    local_path: null,
    notes: inc.notes,
  };
  return { label: inc.invoice_number ?? inc.notes ?? "Kosten", payload };
}

// --- generation engine ---

// Bound the catch-up loop so a schedule whose next_run is far in the past
// (e.g. imported, or the app wasn't opened for a year) can't spawn an
// unbounded number of entries in one boot. 120 ≈ 10 years of monthly runs.
const MAX_CATCHUP = 120;

async function materialiseInvoice(
  payload: InvoicePayload,
  runDate: string,
): Promise<number> {
  const settings = await getInvoiceSettings();
  const number = generateInvoiceNumber(
    settings.invoice_number_format,
    settings.invoice_number_incrementor,
  );
  const dueDate = addDays(runDate, settings.days_till_due);
  const invoiceId = await createInvoice({
    ...(payload.invoice as Record<string, never>),
    invoice_number: number,
    status: "draft",
    issue_date: runDate,
    delivery_date: runDate,
    due_date: dueDate,
    s3_key: null,
  } as Parameters<typeof createInvoice>[0]);
  for (const item of payload.items) {
    await createInvoiceItem({
      ...(item as Record<string, never>),
      invoice_id: invoiceId,
    } as Parameters<typeof createInvoiceItem>[0]);
  }
  await saveInvoiceSettings({
    ...settings,
    invoice_number_incrementor: settings.invoice_number_incrementor + 1,
  });
  return invoiceId;
}

const formatAddr = (
  street?: string | null,
  postalCode?: string | null,
  city?: string | null,
) =>
  [street, [postalCode, city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");

async function tryAutoSendLocalInvoice(
  invoiceId: number,
  sendToOverride: string | null | undefined,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = smtpConfig();
  if (!cfg) return { ok: false, error: "smtp_not_configured" };
  const inv = await getInvoiceById(invoiceId);
  if (!inv) return { ok: false, error: "invoice_not_found" };
  const customer = await getCustomerById(inv.customer_id);
  const to = (sendToOverride?.trim() || customer?.email?.trim() || "");
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { ok: false, error: "missing_recipient_email" };
  }
  const { rows: items } = await listByInvoice(invoiceId);
  const [company, org, invSettings] = await Promise.all([
    getCompanyById(inv.company_id),
    getOrganizationSettings(),
    getInvoiceSettings(),
  ]);
  const issuerName =
    inv.issuer_name || company?.legal_name || org.name || company?.name || "";
  const issuerAddress =
    formatAddr(
      inv.issuer_street ?? company?.street,
      inv.issuer_postal_code ?? company?.postal_code,
      inv.issuer_city ?? company?.city,
    ) ||
    formatAddr(org.street, org.postal_code, org.city) ||
    org.address;
  const recipientAddress = formatAddr(
    inv.recipient_street ?? customer?.street,
    inv.recipient_postal_code ?? customer?.postal_code,
    inv.recipient_city ?? customer?.city,
  );

  // Group VAT totals by tax rate.
  const byRate = new Map<number, { net: number; tax: number }>();
  for (const it of items) {
    const entry = byRate.get(it.tax_rate) ?? { net: 0, tax: 0 };
    entry.net += it.line_total_net_cents;
    entry.tax += (it.line_total_net_cents * it.tax_rate) / 100;
    byRate.set(it.tax_rate, entry);
  }
  const taxGroups = [...byRate.entries()].map(([rate, g]) => ({
    label: `USt. ${rate}%`,
    rate,
    netAmountCents: g.net,
    amountCents: Math.round(g.tax),
  }));

  const pdfData = {
    language: (inv.language || org.default_locale || "de") as Locale,
    legalCountry: (inv.legal_country_code ||
      org.default_legal_country ||
      "DE") as LegalCountry,
    issuerName,
    issuerAddress,
    issuerTaxNumber: inv.issuer_tax_number || company?.tax_number || org.registering_id,
    issuerVatId: inv.issuer_vat_id || company?.vat_id || org.vatin,
    issuerBankAccountHolder:
      inv.issuer_bank_account_holder ||
      company?.bank_account_holder ||
      org.bank_account_holder ||
      org.name,
    issuerBankName: inv.issuer_bank_name || company?.bank_name || org.bank_name,
    issuerBankIban: inv.issuer_bank_iban || company?.bank_iban || org.bank_iban,
    issuerBankBic: inv.issuer_bank_bic || company?.bank_bic || "",
    issuerEmail: org.email,
    issuerWebsite: org.website,
    issuerPhone: org.phone_number,
    logoDataUrl: invSettings.company_logo_data_url,
    recipientName: inv.recipient_name || customer?.name || "",
    recipientAddress,
    invoiceNumber: inv.invoice_number,
    issueDate: inv.issue_date,
    dueDate: inv.due_date || "",
    deliveryDate: inv.delivery_date || inv.issue_date,
    overdueCharge: inv.due_surcharge || 0,
    servicePeriodStart: inv.service_period_start || "",
    servicePeriodEnd: inv.service_period_end || "",
    currency: inv.currency || "EUR",
    notes: inv.notes || "",
    items: items.map((it, idx) => ({
      position: it.position || idx + 1,
      description: it.description,
      quantity: it.quantity,
      unit: it.unit || "Stk",
      unitPriceNetCents: it.unit_price_net_cents,
      taxRate: it.tax_rate,
      lineTotalNetCents: it.line_total_net_cents,
    })),
    subtotalCents: inv.net_cents,
    taxGroups,
    totalCents: inv.gross_cents,
    showClankbookFooter: invSettings.show_clankbook_footer !== 0,
  };

  try {
    const { createInvoicePdf } = await import("$lib/pdf/invoice-pdf-writer");
    const pdf = await createInvoicePdf(pdfData);
    const tr = (translationsFor(pdfData.language) ?? translationsFor("de")).invoiceForm;
    const fill = (s: string) =>
      s
        .replaceAll("{number}", inv.invoice_number)
        .replaceAll("{company}", issuerName);
    await sendInvoiceMail(invoiceId, {
      to,
      subject: fill(tr.mailSubjectDefault),
      text: fill(tr.mailTextDefault),
      fileName: `Rechnung-${inv.invoice_number.replace(/[^a-zA-Z0-9\-_]/g, "-")}`,
      pdf,
    });
    await updateInvoiceStatus(invoiceId, "draft", "sent");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: (e instanceof Error ? e.message : String(e)).slice(0, 240),
    };
  }
}

async function materialiseIncoming(
  payload: IncomingPayload,
  runDate: string,
): Promise<void> {
  await createIncomingInvoice({
    ...(payload as Record<string, never>),
    invoice_date: runDate,
  } as Parameters<typeof createIncomingInvoice>[0]);
}

/**
 * Generate every entry that is due on or before `today` for all active
 * schedules of `companyId`, advancing each schedule's `next_run_date` past
 * `today` (and deactivating it once it passes its `end_date`). Idempotent
 * across boots: an entry is only generated when `next_run_date <= today`, and
 * the cursor is persisted after each schedule, so re-running on the same day
 * produces nothing new.
 *
 * @returns the number of entries generated.
 */
export async function runDueRecurring(
  companyId: number,
  today: string,
): Promise<number> {
  if (cloud()) return 0; // clankbook-server materialises due entries hourly
  const db = await getDb();
  const due = await db.select<RecurringEntry[]>(
    `SELECT * FROM recurring_entries
     WHERE company_id = $1 AND active = 1 AND next_run_date <= $2`,
    [companyId, today],
  );

  let generated = 0;
  for (const r of due) {
    let next = r.next_run_date;
    let last = r.last_run_date;
    let guard = 0;
    let sendStatus: string | null = r.last_send_status ?? null;
    let sendError: string | null = r.last_send_error ?? null;
    while (
      next <= today &&
      (!r.end_date || next <= r.end_date) &&
      guard < MAX_CATCHUP
    ) {
      if (r.kind === "invoice") {
        const invoiceId = await materialiseInvoice(
          JSON.parse(r.payload) as InvoicePayload,
          next,
        );
        if (Number(r.auto_send) === 1) {
          const outcome = await tryAutoSendLocalInvoice(invoiceId, r.send_to);
          sendStatus = outcome.ok ? "sent" : "failed";
          sendError = outcome.ok ? null : outcome.error;
        }
      } else {
        await materialiseIncoming(
          JSON.parse(r.payload) as IncomingPayload,
          next,
        );
      }
      last = next;
      next = advance(next, r.frequency, r.interval_count);
      generated++;
      guard++;
    }
    const exhausted = r.end_date != null && next > r.end_date;
    await db.execute(
      `UPDATE recurring_entries
       SET next_run_date = $1, last_run_date = $2, active = $3,
           last_send_status = $4, last_send_error = $5, updated_at = CURRENT_TIMESTAMP
       WHERE id = $6`,
      [next, last, exhausted ? 0 : 1, sendStatus, sendError, r.id],
    );
  }
  return generated;
}
