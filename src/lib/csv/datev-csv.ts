/**
 * DATEV-Format Buchungsstapel (EXTF CSV) generator.
 *
 * Produces a posting batch the Steuerberater imports directly into DATEV
 * Kanzlei-Rechnungswesen (Stapelverarbeitung > ASCII-Import im DATEV-Format).
 * Format per DATEV spec "Buchungsstapel", header version 700, format
 * version 12: semicolon-separated, decimal comma, CRLF, ANSI (Windows-1252,
 * no BOM). Trailing empty fields may be omitted per spec, so rows carry only
 * the first 14 columns (through Buchungstext).
 */

import {
  computeFiscalYearStart,
  isValidAccountForLength,
  isValidAccountLength,
  isValidDatevBuKey,
  isValidFiscalYearStart,
  periodLabelForRange,
  resolveDatevAccounts,
  type DatevAccountDefaults,
  type ResolvedDatevAccounts,
} from "../datev/accounts";

export interface DatevBooking {
  /** Gross booking amount in cents; rows with 0 are skipped (DATEV rejects zero postings).
   *  kind "bank": signed, > 0 inflow (Bank an Gegenkonto), < 0 outflow. */
  grossCents: number;
  /** Normalized VAT rate: 19, 7, or 0. Drives account + BU key selection. */
  taxRate: number;
  /** ISO date (yyyy-mm-dd); must lie within the export year. */
  date: string;
  /** Belegfeld 1 (invoice number). */
  documentNumber: string;
  /** Buchungstext (customer / supplier name). */
  text: string;
  kind: "revenue" | "expense" | "bank";
  /** kind "bank": line to/from the owner's private account (Privatentnahme / -einlage). */
  private?: boolean;
  /** Optional explicit Konto override (e.g. Debitor 10801, Kreditor 70101, Bank 1200). */
  account?: string;
  /** Optional explicit Gegenkonto override (e.g. 4210 Miete, 4920 Vodafone, 70101 on bank line). */
  contraAccount?: string;
  /** Optional explicit BU-Schlüssel override (e.g. "9" for 19% Vorsteuer). */
  buKey?: string;
  /** True when a bank transaction was not matched by any rule/contact/override and uses default fallback. */
  unmatched?: boolean;
}

export interface DatevExportOptions {
  /** DATEV Beraternummer, 1-7 digits. */
  consultantNumber: string;
  /** DATEV Mandantennummer, 1-5 digits. */
  clientNumber: string;
  skr: "03" | "04";
  year: number;
  /** Optional export range start (YYYY-MM-DD); defaults to `${year}-01-01`. */
  from?: string;
  /** Optional export range end (YYYY-MM-DD); defaults to `${year}-12-31`. */
  to?: string;
  /** Sachkontenlänge (4–8, default 4). */
  accountLength?: number;
  /** Wirtschaftsjahresbeginn (MM-DD, default "01-01"). */
  fiscalYearStart?: string;
  /** Optional Stapelbezeichnung override (default: `Clankbook ${period}`). */
  batchLabel?: string;
  generatedAt: Date;
  /** Optional per-company overrides for SKR default accounts (bank, receivables, payables, etc.). */
  accountDefaults?: DatevAccountDefaults;
}

/** BU-Schlüssel for input tax on non-automatic expense accounts. */
const INPUT_TAX_BU: Record<number, string> = { 19: "9", 7: "8" };

/** Windows-1252 bytes for a JS string; unmappable chars become '?'. */
export function encodeCp1252(s: string): Uint8Array {
  // Chars where cp1252 differs from Latin-1 (the 0x80-0x9F block).
  const extra: Record<number, number> = {
    0x20ac: 0x80,
    0x201a: 0x82,
    0x0192: 0x83,
    0x201e: 0x84,
    0x2026: 0x85,
    0x2020: 0x86,
    0x2021: 0x87,
    0x02c6: 0x88,
    0x2030: 0x89,
    0x0160: 0x8a,
    0x2039: 0x8b,
    0x0152: 0x8c,
    0x017d: 0x8e,
    0x2018: 0x91,
    0x2019: 0x92,
    0x201c: 0x93,
    0x201d: 0x94,
    0x2022: 0x95,
    0x2013: 0x96,
    0x2014: 0x97,
    0x02dc: 0x98,
    0x2122: 0x99,
    0x0161: 0x9a,
    0x203a: 0x9b,
    0x0153: 0x9c,
    0x017e: 0x9e,
    0x0178: 0x9f,
  };
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) out[i] = code;
    else out[i] = extra[code] ?? 0x3f; // '?'
  }
  return out;
}

function centsToDe(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

function quote(s: string): string {
  return `"${s.replace(/[\r\n\0]+/g, " ").replaceAll('"', "'")}"`;
}

function safeText(s: string, max: number): string {
  const flat = s.replace(/[\r\n\t\0]+/g, " ");
  return quote((/^[=+\-@]/.test(flat) ? `'${flat}` : flat).slice(0, max));
}

/** Belegfeld 1 allows only digits, letters and $ % & * + - / per spec. */
function sanitizeDocumentNumber(s: string): string {
  const clean = s.replace(/[^A-Za-z0-9$%&*+\-/]/g, "");
  return (/^[+\-]/.test(clean) ? `'${clean}` : clean).slice(0, 36);
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** Belegdatum is TTMM (day + month, year comes from the header's WJ). */
function toBelegdatum(isoDate: string): string {
  const [, month, day] = isoDate.split("-");
  return `${day}${month}`;
}

function buildHeader(opts: DatevExportOptions): string {
  const d = opts.generatedAt;
  const ts =
    `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}` +
    `${pad(d.getHours(), 2)}${pad(d.getMinutes(), 2)}${pad(d.getSeconds(), 2)}` +
    `${pad(d.getMilliseconds(), 3)}`;
  const from = opts.from ?? `${opts.year}-01-01`;
  const to = opts.to ?? `${opts.year}-12-31`;
  const wjStart = computeFiscalYearStart(from, opts.fiscalYearStart ?? "01-01");
  const accLen = String(opts.accountLength ?? 4);
  const label = opts.batchLabel ?? `Clankbook ${periodLabelForRange(from, to)}`;
  // 31 header fields per spec; unused/reserved ones stay empty.
  const fields = [
    quote("EXTF"), // 1 export marker (third-party origin)
    "700", // 2 header version
    "21", // 3 data category: Buchungsstapel
    quote("Buchungsstapel"), // 4 format name
    "13", // 5 format version
    ts, // 6 created at
    "", // 7 imported (reserved)
    quote("RE"), // 8 origin
    quote("Clankbook"), // 9 exported by
    "", // 10 imported by
    opts.consultantNumber, // 11 Beraternummer
    opts.clientNumber, // 12 Mandantennummer
    wjStart, // 13 fiscal year start
    accLen, // 14 G/L account number length
    from.replaceAll("-", ""), // 15 date from
    to.replaceAll("-", ""), // 16 date to
    quote(label), // 17 batch label
    "", // 18 dictation shorthand
    "1", // 19 posting type: Finanzbuchführung
    "0", // 20 accounting purpose
    "0", // 21 locked (Festschreibung)
    quote("EUR"), // 22 currency
    "", // 23 reserved
    "", // 24 derivative flag
    "", // 25 reserved
    "", // 26 reserved
    quote(opts.skr), // 27 chart of accounts
    "", // 28 industry solution id
    "", // 29 reserved
    "", // 30 reserved
    "", // 31 application info
  ];
  return fields.join(";");
}

const COLUMN_CAPTIONS = [
  "Umsatz (ohne Soll/Haben-Kz)",
  "Soll/Haben-Kennzeichen",
  "WKZ Umsatz",
  "Kurs",
  "Basis-Umsatz",
  "WKZ Basis-Umsatz",
  "Konto",
  "Gegenkonto (ohne BU-Schlüssel)",
  "BU-Schlüssel",
  "Belegdatum",
  "Belegfeld 1",
  "Belegfeld 2",
  "Skonto",
  "Buchungstext",
];

function buildBankLine(
  b: DatevBooking,
  accounts: ResolvedDatevAccounts,
): string {
  // Konto = bank: inflow debits it (S), outflow credits it (H). The other
  // side clears the receivable/payable booked from the invoice, uses a
  // matched rule/override, or is Privatentnahme / Privateinlage.
  const inflow = b.grossCents > 0;
  const konto = b.account || accounts.bank;
  const gegenkonto =
    b.contraAccount ||
    (b.private
      ? inflow
        ? accounts.privateIn
        : accounts.privateOut
      : inflow
        ? accounts.receivables
        : accounts.payables);
  const bu = b.buKey ?? "";
  return [
    centsToDe(Math.abs(b.grossCents)),
    quote(inflow ? "S" : "H"),
    quote("EUR"),
    "",
    "",
    "",
    konto,
    gegenkonto,
    bu ? quote(bu) : "",
    toBelegdatum(b.date),
    quote(sanitizeDocumentNumber(b.documentNumber)),
    "",
    "",
    safeText(b.text, 60),
  ].join(";");
}

function buildBookingLine(
  b: DatevBooking,
  accounts: ResolvedDatevAccounts,
): string {
  if (b.kind === "bank") return buildBankLine(b, accounts);
  // Revenue: debit receivables/Debitor against the rate's Automatikkonto (no BU key
  // allowed on automatic accounts). Expense: credit payables/Kreditor against the
  // expense account with an explicit input-tax BU key.
  const isRevenue = b.kind === "revenue";
  const konto =
    b.account || (isRevenue ? accounts.receivables : accounts.payables);
  const gegenkonto =
    b.contraAccount ||
    (isRevenue
      ? (accounts.revenue[b.taxRate] ?? accounts.revenue[0])
      : accounts.expense);
  const bu = b.buKey ?? (isRevenue ? "" : (INPUT_TAX_BU[b.taxRate] ?? ""));
  const fields = [
    centsToDe(b.grossCents), // 1 Umsatz
    quote(isRevenue ? "S" : "H"), // 2 Soll/Haben (side of Konto)
    quote("EUR"), // 3 WKZ
    "", // 4 Kurs
    "", // 5 Basis-Umsatz
    "", // 6 WKZ Basis-Umsatz
    konto, // 7 Konto
    gegenkonto, // 8 Gegenkonto
    bu ? quote(bu) : "", // 9 BU-Schlüssel
    toBelegdatum(b.date), // 10 Belegdatum TTMM
    quote(sanitizeDocumentNumber(b.documentNumber)), // 11 Belegfeld 1
    "", // 12 Belegfeld 2
    "", // 13 Skonto
    safeText(b.text, 60), // 14 Buchungstext
  ];
  return fields.join(";");
}

/**
 * Build the complete EXTF file content. Encode with {@link encodeCp1252}
 * before writing — DATEV requires ANSI, not UTF-8.
 */
export function generateDatevBuchungsstapel(
  bookings: DatevBooking[],
  opts: DatevExportOptions,
): string {
  const accounts = resolveDatevAccounts(opts.skr, opts.accountDefaults);
  const lines = [buildHeader(opts), COLUMN_CAPTIONS.map(quote).join(";")];
  for (const b of bookings) {
    if (b.grossCents === 0) continue;
    lines.push(buildBookingLine(b, accounts));
  }
  return lines.join("\r\n") + "\r\n";
}

export interface DatevValidationIssue {
  code: string;
  severity: "error" | "warning";
  message: string;
  rowIndex?: number;
}

export interface DatevExportSummary {
  totalBookings: number;
  revenueCount: number;
  expenseCount: number;
  bankCount: number;
  unmatchedBankCount: number;
  zeroAmountCount: number;
  debitCents: number;
  creditCents: number;
  bankInflowCents: number;
  bankOutflowCents: number;
  bankNetCents: number;
}

export interface DatevValidationResult {
  valid: boolean;
  errors: DatevValidationIssue[];
  warnings: DatevValidationIssue[];
  summary: DatevExportSummary;
}

/** Pre-export validation & Kontrollsumme (matches server validateDatevExport). */
export function validateDatevExport(
  bookings: readonly DatevBooking[],
  opts: Pick<
    DatevExportOptions,
    | "consultantNumber"
    | "clientNumber"
    | "skr"
    | "accountLength"
    | "fiscalYearStart"
    | "accountDefaults"
  >,
): DatevValidationResult {
  const errors: DatevValidationIssue[] = [];
  const warnings: DatevValidationIssue[] = [];
  const accLen = opts.accountLength ?? 4;

  if (!/^\d{1,7}$/.test(opts.consultantNumber ?? "")) {
    errors.push({
      code: "missing_consultant_number",
      severity: "error",
      message: "DATEV-Beraternummer fehlt oder ist ungültig (1–7 Ziffern).",
    });
  }
  if (!/^\d{1,5}$/.test(opts.clientNumber ?? "")) {
    errors.push({
      code: "missing_client_number",
      severity: "error",
      message: "DATEV-Mandantennummer fehlt oder ist ungültig (1–5 Ziffern).",
    });
  }
  if (!isValidAccountLength(accLen)) {
    errors.push({
      code: "invalid_account_length",
      severity: "error",
      message: "Sachkontenlänge muss zwischen 4 und 8 liegen.",
    });
  }
  if (opts.fiscalYearStart && !isValidFiscalYearStart(opts.fiscalYearStart)) {
    errors.push({
      code: "invalid_fiscal_year_start",
      severity: "error",
      message: "Wirtschaftsjahresbeginn muss im Format MM-TT vorliegen (z. B. 01-01).",
    });
  }

  const resolvedDefaults = resolveDatevAccounts(opts.skr, opts.accountDefaults);
  const summary: DatevExportSummary = {
    totalBookings: 0,
    revenueCount: 0,
    expenseCount: 0,
    bankCount: 0,
    unmatchedBankCount: 0,
    zeroAmountCount: 0,
    debitCents: 0,
    creditCents: 0,
    bankInflowCents: 0,
    bankOutflowCents: 0,
    bankNetCents: 0,
  };

  for (let i = 0; i < bookings.length; i++) {
    const b = bookings[i];
    if (b.grossCents === 0) {
      summary.zeroAmountCount++;
      warnings.push({
        code: "zero_amount",
        severity: "warning",
        rowIndex: i,
        message: `Zeile ${i + 1} (${b.text || b.date}): Betrag 0,00 € wird beim DATEV-Export übersprungen.`,
      });
      continue;
    }

    summary.totalBookings++;
    const abs = Math.abs(b.grossCents);
    let konto: string;
    let gegenkonto: string;
    let bu: string;

    if (b.kind === "bank") {
      summary.bankCount++;
      const inflow = b.grossCents > 0;
      if (inflow) {
        summary.debitCents += abs;
        summary.bankInflowCents += abs;
      } else {
        summary.creditCents += abs;
        summary.bankOutflowCents += abs;
      }
      konto = b.account || resolvedDefaults.bank;
      gegenkonto =
        b.contraAccount ||
        (b.private
          ? inflow
            ? resolvedDefaults.privateIn
            : resolvedDefaults.privateOut
          : inflow
            ? resolvedDefaults.receivables
            : resolvedDefaults.payables);
      bu = b.buKey ?? "";
      if (b.unmatched) {
        summary.unmatchedBankCount++;
        warnings.push({
          code: "unmatched_bank_row",
          severity: "warning",
          rowIndex: i,
          message: `Unkontierter Bankumsatz ${b.date} „${b.text}“ nutzt Standardkonto ${gegenkonto}.`,
        });
      }
    } else if (b.kind === "revenue") {
      summary.revenueCount++;
      if (b.grossCents > 0) summary.debitCents += abs;
      else summary.creditCents += abs;
      konto = b.account || resolvedDefaults.receivables;
      gegenkonto =
        b.contraAccount ||
        (resolvedDefaults.revenue[b.taxRate] ?? resolvedDefaults.revenue[0]);
      bu = b.buKey ?? "";
    } else {
      summary.expenseCount++;
      if (b.grossCents > 0) summary.creditCents += abs;
      else summary.debitCents += abs;
      konto = b.account || resolvedDefaults.payables;
      gegenkonto = b.contraAccount || resolvedDefaults.expense;
      bu = b.buKey ?? (INPUT_TAX_BU[b.taxRate] ?? "");
    }

    if (isValidAccountLength(accLen)) {
      if (!isValidAccountForLength(konto, accLen)) {
        errors.push({
          code: "invalid_account",
          severity: "error",
          rowIndex: i,
          message: `Zeile ${i + 1}: Konto „${konto}“ passt nicht zur Sachkontenlänge ${accLen}.`,
        });
      }
      if (!isValidAccountForLength(gegenkonto, accLen)) {
        errors.push({
          code: "invalid_contra_account",
          severity: "error",
          rowIndex: i,
          message: `Zeile ${i + 1}: Gegenkonto „${gegenkonto}“ passt nicht zur Sachkontenlänge ${accLen}.`,
        });
      }
    }
    if (bu && !isValidDatevBuKey(bu)) {
      errors.push({
        code: "invalid_bu_key",
        severity: "error",
        rowIndex: i,
        message: `Zeile ${i + 1}: Ungültiger BU-Schlüssel „${bu}“.`,
      });
    }
  }

  summary.bankNetCents = summary.bankInflowCents - summary.bankOutflowCents;
  if (summary.totalBookings === 0) {
    warnings.push({
      code: "no_bookings",
      severity: "warning",
      message: "Keine Buchungen im gewählten Zeitraum vorhanden.",
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary,
  };
}
