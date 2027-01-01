import { api, cloud } from "$lib/cloud";
import { getDb } from "./connection";
import { yearBounds } from "./dashboard";
import { createLogger } from "$lib/logger";
import type { DatevBooking } from "$lib/csv/datev-csv";
import {
  resolveBankAccounts,
  resolveExpenseAccounts,
  resolveRevenueAccount,
  type BankBookingRuleInput,
  type DatevAccountRule,
  type PartnerAccountInfo,
} from "$lib/datev/accounts";

const log = createLogger("datev");

interface RevenueRow {
  invoice_number: string;
  issue_date: string;
  partner: string;
  customer_datev_account: string | null;
  tax_rate: number;
  net_cents: number;
}

interface ExpenseRow {
  invoice_number: string | null;
  invoice_date: string;
  partner: string;
  net_cents: number;
  tax_cents: number;
  notes: string | null;
  datev_account: string | null;
  datev_bu_key: string | null;
  supplier_datev_account: string | null;
  supplier_contra_account: string | null;
  supplier_bu_key: string | null;
}

interface BankRow {
  booking_date: string;
  partner_name: string;
  partner_iban: string | null;
  type: string;
  reference: string;
  amount_cents: number;
  datev_account?: string | null;
  datev_bu_key?: string | null;
}

/** Imported bank line as signed booking, or null for a move between Spaces
 *  of the same account (transfer without partner IBAN, e.g. a tax reserve Space):
 *  the money never leaves the bank account, so there is nothing to book.
 *  `privateAccounts`: comma-separated partner names of the owner's private
 *  accounts (setting datev_private_accounts), booked as Privatentnahme/-einlage. */
export function bankBooking(
  b: BankRow,
  privateAccounts: string,
  rules?: readonly DatevAccountRule[],
  customers?: readonly PartnerAccountInfo[],
  bookingRules?: readonly BankBookingRuleInput[],
  accountLength = 4,
): DatevBooking | null {
  const resolved = resolveBankAccounts({
    ...b,
    privateAccounts,
    accountLength,
    bookingRules,
    rules,
    customers,
  });
  if (resolved.skip) return null;
  return {
    grossCents: b.amount_cents,
    taxRate: 0,
    date: b.booking_date,
    documentNumber: "",
    text:
      resolved.bookingText ||
      [b.partner_name, b.reference].filter(Boolean).join(" "),
    kind: "bank",
    private: resolved.private,
    ...(resolved.contraAccount ? { contraAccount: resolved.contraAccount } : {}),
    ...(resolved.buKey ? { buKey: resolved.buKey } : {}),
    ...(resolved.matched === false ? { unmatched: true } : {}),
  };
}

/** Snap a derived percentage to the German standard rates used for
 *  account/BU mapping; anything else falls through as 0 (booked gross). */
function normalizeRate(rate: number): number {
  if (Math.abs(rate - 19) <= 0.5) return 19;
  if (Math.abs(rate - 7) <= 0.5) return 7;
  return 0;
}

/**
 * Booking source rows for the DATEV Buchungsstapel export: one row per
 * outgoing invoice and VAT rate (sent/paid only, same filter as the UStVA
 * report) plus one row per incoming invoice and imported bank transaction,
 * all within the given year.
 */
export async function getDatevBookingRows(
  companyId: number,
  yearOrRange: number | { from: string; to: string },
): Promise<DatevBooking[]> {
  const isRange = typeof yearOrRange !== "number";
  const from = isRange ? yearOrRange.from : `${yearOrRange}-01-01`;
  const to = isRange ? yearOrRange.to : `${yearOrRange}-12-31`;
  if (cloud())
    return api(`/api/reports/datev-bookings?from=${from}&to=${to}`);
  const db = await getDb();

  const [org] = await db.select<
    { datev_private_accounts: string; datev_account_length?: number }[]
  >(
    "SELECT datev_private_accounts, datev_account_length FROM settings_organization WHERE id = 1",
  );
  const accountLength = Number(org?.datev_account_length ?? 4) || 4;

  const rules = await db.select<DatevAccountRule[]>(
    `SELECT account_number, name, category, bu_key, match_pattern, direction, notes, active
     FROM datev_accounts
     WHERE company_id = $1
     ORDER BY id`,
    [companyId],
  );

  const bookingRules = await db.select<BankBookingRuleInput[]>(
    `SELECT id, priority, name, partner_name_pattern, partner_match_mode,
            partner_iban, payment_reference_pattern, transaction_type, direction,
            contra_account, bu_key, customer_id, booking_text_template, active
     FROM bank_booking_rules
     WHERE company_id = $1
     ORDER BY priority ASC, id ASC`,
    [companyId],
  );

  const partnerAccounts = await db.select<PartnerAccountInfo[]>(
    `SELECT id, name, type, datev_account, default_contra_account, datev_bu_key
     FROM customers
     WHERE company_id = $1
       AND ((datev_account IS NOT NULL AND datev_account <> '')
            OR (default_contra_account IS NOT NULL AND default_contra_account <> ''))
     ORDER BY id`,
    [companyId],
  );

  const [startBound, endBound] = isRange
    ? [from, to]
    : yearBounds(yearOrRange);
  const endOp = isRange ? "<=" : "<";

  const revenueRows = await db.select<RevenueRow[]>(
    `SELECT i.invoice_number,
            i.issue_date,
            COALESCE(NULLIF(i.recipient_name, ''), c.name, '') AS partner,
            c.datev_account AS customer_datev_account,
            ii.tax_rate,
            COALESCE(SUM(ii.line_total_net_cents), 0) AS net_cents
     FROM invoices i
     JOIN invoice_items ii ON ii.invoice_id = i.id
     LEFT JOIN customers c ON c.id = i.customer_id
     WHERE i.company_id = $1
       AND i.issue_date >= $2 AND i.issue_date ${endOp} $3
       AND i.status IN ('sent', 'paid')
     GROUP BY i.id, ii.tax_rate
     ORDER BY i.issue_date, i.invoice_number, ii.tax_rate DESC`,
    [companyId, startBound, endBound],
  );

  const expenseRows = await db.select<ExpenseRow[]>(
    `SELECT ii.invoice_number,
            ii.invoice_date,
            COALESCE(c.name, '') AS partner,
            ii.net_cents,
            ii.tax_cents,
            ii.notes,
            ii.datev_account,
            ii.datev_bu_key,
            c.datev_account AS supplier_datev_account,
            c.default_contra_account AS supplier_contra_account,
            c.datev_bu_key AS supplier_bu_key
     FROM incoming_invoices ii
     LEFT JOIN customers c ON c.id = ii.supplier_id
     WHERE ii.company_id = $1 AND ii.invoice_date >= $2 AND ii.invoice_date ${endOp} $3
     ORDER BY ii.invoice_date, ii.id`,
    [companyId, startBound, endBound],
  );

  const bookings: DatevBooking[] = [];

  for (const r of revenueRows) {
    const rate = normalizeRate(r.tax_rate);
    const account = resolveRevenueAccount({
      partner: r.partner,
      customerAccount: r.customer_datev_account,
      rules,
    });
    bookings.push({
      grossCents: r.net_cents + Math.round((r.net_cents * r.tax_rate) / 100),
      taxRate: rate,
      date: r.issue_date,
      documentNumber: r.invoice_number,
      text: r.partner,
      kind: "revenue",
      ...(account ? { account } : {}),
    });
  }

  for (const e of expenseRows) {
    const derived = e.net_cents > 0 ? (e.tax_cents / e.net_cents) * 100 : 0;
    const resolved = resolveExpenseAccounts({
      partner: e.partner,
      notes: e.notes,
      invoiceAccount: e.datev_account,
      invoiceBuKey: e.datev_bu_key,
      supplierAccount: e.supplier_datev_account,
      supplierContraAccount: e.supplier_contra_account,
      supplierBuKey: e.supplier_bu_key,
      accountLength,
      rules,
    });
    bookings.push({
      grossCents: e.net_cents + e.tax_cents,
      taxRate: normalizeRate(derived),
      date: e.invoice_date,
      documentNumber: e.invoice_number ?? "",
      text: e.partner,
      kind: "expense",
      ...(resolved.account ? { account: resolved.account } : {}),
      ...(resolved.contraAccount ? { contraAccount: resolved.contraAccount } : {}),
      ...(resolved.buKey ? { buKey: resolved.buKey } : {}),
    });
  }

  const bankRows = await db.select<BankRow[]>(
    `SELECT booking_date, partner_name, partner_iban, type, reference, amount_cents, datev_account, datev_bu_key
     FROM bank_transactions
     WHERE company_id = $1 AND booking_date >= $2 AND booking_date ${endOp} $3
     ORDER BY booking_date, id`,
    [companyId, startBound, endBound],
  );
  for (const b of bankRows) {
    const booking = bankBooking(
      b,
      org?.datev_private_accounts ?? "",
      rules,
      partnerAccounts,
      bookingRules,
      accountLength,
    );
    if (booking) bookings.push(booking);
  }

  log.debug("DATEV booking rows", { from, to, count: bookings.length });
  return bookings;
}
