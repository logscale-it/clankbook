/**
 * DATEV account definitions (Kontenplan), default account overrides,
 * partner/rule-based account resolution, and Kontenplan CSV import.
 *
 * Pure TypeScript with zero DB/DOM dependencies so local desktop mode,
 * web mode, and unit tests share one deterministic accounting engine.
 */

export type DatevAccountCategory =
  | "debitoren"
  | "kreditoren"
  | "aufwand"
  | "ertrag"
  | "privat"
  | "finanzkonto"
  | "sonstige";

export type DatevDirection = "any" | "inflow" | "outflow";
export type DatevTaxMethod = "soll" | "ist";
export type BankRuleDirection = "any" | "in" | "out";
export type BankRuleMatchMode = "contains" | "regex";

export const DATEV_ACCOUNT_CATEGORIES: readonly DatevAccountCategory[] = [
  "debitoren",
  "kreditoren",
  "aufwand",
  "ertrag",
  "privat",
  "finanzkonto",
  "sonstige",
] as const;

export const DATEV_DIRECTIONS: readonly DatevDirection[] = [
  "any",
  "inflow",
  "outflow",
] as const;

export const DATEV_TAX_METHODS: readonly DatevTaxMethod[] = [
  "soll",
  "ist",
] as const;

export const BANK_RULE_DIRECTIONS: readonly BankRuleDirection[] = [
  "any",
  "in",
  "out",
] as const;

export const BANK_RULE_MATCH_MODES: readonly BankRuleMatchMode[] = [
  "contains",
  "regex",
] as const;

export interface DatevAccountRule {
  account_number: string;
  name: string;
  category: DatevAccountCategory;
  bu_key: string;
  match_pattern: string;
  direction: DatevDirection;
  notes?: string;
  active?: number;
}

export interface BankBookingRuleInput {
  id?: number;
  priority?: number;
  name?: string;
  partner_name_pattern?: string;
  partner_match_mode?: BankRuleMatchMode;
  partner_iban?: string;
  payment_reference_pattern?: string;
  transaction_type?: string;
  direction?: BankRuleDirection;
  contra_account?: string;
  bu_key?: string;
  customer_id?: number | null;
  booking_text_template?: string;
  active?: number;
}

export interface DatevAccountDefaults {
  bank?: string;
  receivables?: string;
  payables?: string;
  privateOut?: string;
  privateIn?: string;
  clearing?: string;
  expense?: string;
  revenue19?: string;
  revenue7?: string;
  revenue0?: string;
}

export const DATEV_DEFAULT_ACCOUNT_KEYS: readonly (keyof DatevAccountDefaults)[] =
  [
    "bank",
    "receivables",
    "payables",
    "privateOut",
    "privateIn",
    "clearing",
    "expense",
    "revenue19",
    "revenue7",
    "revenue0",
  ] as const;

export interface ResolvedDatevAccounts {
  bank: string;
  receivables: string;
  payables: string;
  privateOut: string;
  privateIn: string;
  clearing: string;
  expense: string;
  revenue: Record<number, string>;
}

export const BASE_DATEV_ACCOUNTS: Record<"03" | "04", ResolvedDatevAccounts> = {
  "03": {
    receivables: "1400",
    payables: "1600",
    bank: "1200",
    privateOut: "1800",
    privateIn: "1890",
    clearing: "1590",
    expense: "4900",
    revenue: { 19: "8400", 7: "8300", 0: "8120" },
  },
  "04": {
    receivables: "1200",
    payables: "3300",
    bank: "1800",
    privateOut: "2100",
    privateIn: "2180",
    clearing: "1370",
    expense: "6300",
    revenue: { 19: "4400", 7: "4300", 0: "4120" },
  },
};

export interface StandardAccountDefinition {
  account_number: string;
  name: string;
  category: DatevAccountCategory;
  bu_key: string;
  direction: DatevDirection;
  notes: string;
}

/** Standard German SKR03 G/L account definitions for small businesses / freelancers. */
export const STANDARD_ACCOUNTS_SKR03: readonly StandardAccountDefinition[] = [
  { account_number: "1200", name: "Bank (Geschäftskonto)", category: "finanzkonto", bu_key: "", direction: "any", notes: "SKR03 Finanzkonto" },
  { account_number: "1400", name: "Forderungen aus Lieferungen und Leistungen", category: "debitoren", bu_key: "", direction: "inflow", notes: "SKR03 Sammelkonto Debitoren" },
  { account_number: "1590", name: "Durchlaufende Posten", category: "sonstige", bu_key: "", direction: "any", notes: "SKR03 Klärungs-/Durchlaufkonto" },
  { account_number: "1600", name: "Verbindlichkeiten aus Lieferungen und Leistungen", category: "kreditoren", bu_key: "", direction: "outflow", notes: "SKR03 Sammelkonto Kreditoren" },
  { account_number: "1800", name: "Privatentnahmen allgemein", category: "privat", bu_key: "", direction: "outflow", notes: "SKR03 Privatentnahme" },
  { account_number: "1890", name: "Privateinlagen", category: "privat", bu_key: "", direction: "inflow", notes: "SKR03 Privateinlage" },
  { account_number: "2709", name: "Sonstige Erträge betrieblich und regelmäßig", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR03 z. B. Cashback" },
  { account_number: "4210", name: "Miete", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Raumkosten" },
  { account_number: "4600", name: "Werbekosten", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Marketing & Werbung" },
  { account_number: "4650", name: "Bewirtungskosten", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Bewirtung" },
  { account_number: "4670", name: "Reisekosten Unternehmer", category: "aufwand", bu_key: "", direction: "outflow", notes: "SKR03 Reisekosten" },
  { account_number: "4900", name: "Sonstige betriebliche Aufwendungen", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Standard-Aufwandskonto" },
  { account_number: "4920", name: "Telefon / Internet", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Telekommunikation" },
  { account_number: "4930", name: "Bürobedarf", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Bürobedarf" },
  { account_number: "4940", name: "Zeitschriften, Bücher, Software", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Fachliteratur / Lizenzen" },
  { account_number: "4950", name: "Rechts- und Beratungskosten", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR03 Steuerberatung / Recht" },
  { account_number: "4970", name: "Nebenkosten des Geldverkehrs", category: "aufwand", bu_key: "", direction: "outflow", notes: "SKR03 Bankgebühren" },
  { account_number: "8120", name: "Steuerfreie Umsätze", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR03 Erlöse 0%" },
  { account_number: "8300", name: "Erlöse 7% USt", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR03 Automatikkonto 7%" },
  { account_number: "8400", name: "Erlöse 19% USt", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR03 Automatikkonto 19%" },
];

/** Standard German SKR04 G/L account definitions for small businesses / freelancers. */
export const STANDARD_ACCOUNTS_SKR04: readonly StandardAccountDefinition[] = [
  { account_number: "1200", name: "Forderungen aus Lieferungen und Leistungen", category: "debitoren", bu_key: "", direction: "inflow", notes: "SKR04 Sammelkonto Debitoren" },
  { account_number: "1370", name: "Durchlaufende Posten", category: "sonstige", bu_key: "", direction: "any", notes: "SKR04 Klärungs-/Durchlaufkonto" },
  { account_number: "1800", name: "Bank (Geschäftskonto)", category: "finanzkonto", bu_key: "", direction: "any", notes: "SKR04 Finanzkonto" },
  { account_number: "2100", name: "Privatentnahmen allgemein", category: "privat", bu_key: "", direction: "outflow", notes: "SKR04 Privatentnahme" },
  { account_number: "2180", name: "Privateinlagen", category: "privat", bu_key: "", direction: "inflow", notes: "SKR04 Privateinlage" },
  { account_number: "3300", name: "Verbindlichkeiten aus Lieferungen und Leistungen", category: "kreditoren", bu_key: "", direction: "outflow", notes: "SKR04 Sammelkonto Kreditoren" },
  { account_number: "4120", name: "Steuerfreie Umsätze", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR04 Erlöse 0%" },
  { account_number: "4300", name: "Erlöse 7% USt", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR04 Automatikkonto 7%" },
  { account_number: "4400", name: "Erlöse 19% USt", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR04 Automatikkonto 19%" },
  { account_number: "4830", name: "Sonstige betriebliche Erträge", category: "ertrag", bu_key: "", direction: "inflow", notes: "SKR04 z. B. Cashback" },
  { account_number: "6300", name: "Sonstige betriebliche Aufwendungen", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Standard-Aufwandskonto" },
  { account_number: "6310", name: "Miete", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Raumkosten" },
  { account_number: "6600", name: "Werbekosten", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Marketing & Werbung" },
  { account_number: "6640", name: "Bewirtungskosten", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Bewirtung" },
  { account_number: "6670", name: "Reisekosten Unternehmer", category: "aufwand", bu_key: "", direction: "outflow", notes: "SKR04 Reisekosten" },
  { account_number: "6805", name: "Telefon / Internet", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Telekommunikation" },
  { account_number: "6815", name: "Bürobedarf", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Bürobedarf" },
  { account_number: "6820", name: "Zeitschriften, Bücher, Software", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Fachliteratur / Lizenzen" },
  { account_number: "6825", name: "Rechts- und Beratungskosten", category: "aufwand", bu_key: "9", direction: "outflow", notes: "SKR04 Steuerberatung / Recht" },
  { account_number: "6855", name: "Nebenkosten des Geldverkehrs", category: "aufwand", bu_key: "", direction: "outflow", notes: "SKR04 Bankgebühren" },
];

export function standardDatevAccounts(
  skr: "03" | "04",
): readonly StandardAccountDefinition[] {
  return skr === "04" ? STANDARD_ACCOUNTS_SKR04 : STANDARD_ACCOUNTS_SKR03;
}

/** Valid DATEV account number: 4-9 digits (4-digit Sachkonto or 5+-digit Personenkonto). */
export function isValidDatevAccount(v: string | null | undefined): boolean {
  return typeof v === "string" && /^\d{4,9}$/.test(v.trim());
}

/** Valid DATEV BU-Schlüssel: 1-3 digits (e.g. "9" for 19% Vorsteuer, "8" for 7%). */
export function isValidDatevBuKey(v: string | null | undefined): boolean {
  return typeof v === "string" && /^\d{1,3}$/.test(v.trim());
}

export function isValidAccountLength(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 4 && v <= 8;
}

export function isValidFiscalYearStart(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{2}-\d{2}$/.test(v.trim())) return false;
  const [mm, dd] = v.trim().split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(2024, mm - 1, dd));
  return d.getUTCMonth() === mm - 1 && d.getUTCDate() === dd;
}

export function isValidAccountForLength(
  accountNumber: string,
  accountLength = 4,
): boolean {
  const s = accountNumber.trim();
  if (!/^\d{4,9}$/.test(s)) return false;
  return s.length === accountLength || (s.length >= accountLength + 1 && s.length <= 9);
}

/** With Sachkontenlänge = 4, 5+ digit numbers are Personenkonten (Debitoren / Kreditoren). */
export function isPersonalAccount(
  accountNumber: string,
  accountLength = 4,
): boolean {
  const s = accountNumber.trim();
  return /^\d{5,9}$/.test(s) && s.length > accountLength;
}

export function computeFiscalYearStart(
  fromIso: string,
  fiscalYearStart = "01-01",
): string {
  const fy = isValidFiscalYearStart(fiscalYearStart)
    ? fiscalYearStart.trim()
    : "01-01";
  const year = Number(fromIso.slice(0, 4));
  const mmdd = fromIso.slice(5, 10);
  const fyYear = mmdd < fy ? year - 1 : year;
  return `${fyYear}${fy.replace("-", "")}`;
}

export interface ParsedDatevPeriod {
  period: string;
  from: string;
  to: string;
  year: number;
  fileName: string;
  batchLabel: string;
}

export function parseDatevPeriod(raw: unknown): ParsedDatevPeriod | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const mMonth = s.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (mMonth) {
    const year = Number(mMonth[1]);
    const month = Number(mMonth[2]);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, "0");
    return {
      period: s,
      from: `${year}-${mm}-01`,
      to: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
      year,
      fileName: `EXTF_Buchungsstapel_${s}.csv`,
      batchLabel: `Clankbook ${s}`,
    };
  }
  const mQuarter = s.match(/^(\d{4})-Q([1-4])$/);
  if (mQuarter) {
    const year = Number(mQuarter[1]);
    const q = Number(mQuarter[2]);
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = q * 3;
    const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
    return {
      period: s,
      from: `${year}-${String(startMonth).padStart(2, "0")}-01`,
      to: `${year}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
      year,
      fileName: `EXTF_Buchungsstapel_${s}.csv`,
      batchLabel: `Clankbook ${s}`,
    };
  }
  const mYear = s.match(/^(\d{4})$/);
  if (mYear) {
    const year = Number(mYear[1]);
    if (year < 1900 || year > 9999) return null;
    return {
      period: s,
      from: `${year}-01-01`,
      to: `${year}-12-31`,
      year,
      fileName: `EXTF_Buchungsstapel_${year}.csv`,
      batchLabel: `Clankbook ${year}`,
    };
  }
  return null;
}

export function periodLabelForRange(from: string, to: string): string {
  const year = from.slice(0, 4);
  if (from === `${year}-01-01` && to === `${year}-12-31`) return year;
  if (from.slice(0, 7) === to.slice(0, 7)) {
    const y = Number(year);
    const m = Number(from.slice(5, 7));
    const lastDay = String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0");
    if (from.endsWith("-01") && to.endsWith(`-${lastDay}`)) return from.slice(0, 7);
  }
  return `${from}_${to}`;
}

export function cleanAccount(v: string | null | undefined): string {
  const s = (v ?? "").trim();
  return isValidDatevAccount(s) ? s : "";
}

export function cleanBuKey(v: string | null | undefined): string {
  const s = (v ?? "").trim();
  return isValidDatevBuKey(s) ? s : "";
}

/** Parse a JSON string (or object) of per-company DATEV default account overrides. */
export function parseDatevAccountDefaults(
  raw: string | DatevAccountDefaults | null | undefined,
): DatevAccountDefaults {
  if (!raw) return {};
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "{}") return {};
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out: DatevAccountDefaults = {};
  for (const key of DATEV_DEFAULT_ACCOUNT_KEYS) {
    const val = (obj as Record<string, unknown>)[key];
    if (typeof val === "string" && isValidDatevAccount(val)) {
      out[key] = val.trim();
    }
  }
  return out;
}

export function serializeDatevAccountDefaults(
  defaults: DatevAccountDefaults,
): string {
  const clean: DatevAccountDefaults = {};
  for (const key of DATEV_DEFAULT_ACCOUNT_KEYS) {
    const val = defaults[key];
    if (typeof val === "string" && isValidDatevAccount(val)) {
      clean[key] = val.trim();
    }
  }
  return JSON.stringify(clean);
}

/** Merge SKR03/SKR04 base accounts with optional per-company default overrides. */
export function resolveDatevAccounts(
  skr: "03" | "04",
  defaults?: DatevAccountDefaults,
): ResolvedDatevAccounts {
  const base = BASE_DATEV_ACCOUNTS[skr];
  if (!defaults) {
    return { ...base, revenue: { ...base.revenue } };
  }
  return {
    bank: cleanAccount(defaults.bank) || base.bank,
    receivables: cleanAccount(defaults.receivables) || base.receivables,
    payables: cleanAccount(defaults.payables) || base.payables,
    privateOut: cleanAccount(defaults.privateOut) || base.privateOut,
    privateIn: cleanAccount(defaults.privateIn) || base.privateIn,
    clearing: cleanAccount(defaults.clearing) || base.clearing,
    expense: cleanAccount(defaults.expense) || base.expense,
    revenue: {
      19: cleanAccount(defaults.revenue19) || base.revenue[19],
      7: cleanAccount(defaults.revenue7) || base.revenue[7],
      0: cleanAccount(defaults.revenue0) || base.revenue[0],
    },
  };
}

/** Normalize text for case-, punctuation-, and hyphen/space-insensitive matching. */
export function normalizeMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[-_./\\*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function termMatches(haystackNorm: string, termNorm: string): boolean {
  if (!haystackNorm || !termNorm) return false;
  if (termNorm.length <= 4) {
    // Short tokens (e.g. "aws") match whole words to avoid false positives like "laws".
    const padded = ` ${haystackNorm} `;
    return padded.includes(` ${termNorm} `);
  }
  return haystackNorm.includes(termNorm);
}

const UNSAFE_REGEX = /\([^)]*[+*][^)]*\)[+*?]|\(\?/;

export function isValidRegexPattern(pattern: string): boolean {
  if (pattern.length > 200 || UNSAFE_REGEX.test(pattern)) return false;
  try {
    new RegExp(pattern, "i");
    return true;
  } catch {
    return false;
  }
}

export function safeRegexTest(pattern: string, input: string): boolean {
  if (!pattern || !isValidRegexPattern(pattern)) return false;
  try {
    return new RegExp(pattern, "i").test(input);
  } catch {
    return false;
  }
}

export function isSpecificBankRule(rule: BankBookingRuleInput): boolean {
  return Boolean(
    rule.partner_name_pattern?.trim() ||
      rule.partner_iban?.trim() ||
      rule.payment_reference_pattern?.trim() ||
      rule.transaction_type?.trim(),
  );
}

function textMatchesPattern(
  rawText: string,
  rawPattern: string,
  mode: BankRuleMatchMode,
): boolean {
  const pat = rawPattern.trim();
  if (!pat) return true;
  if (mode === "regex") return safeRegexTest(pat, rawText);
  if (pat.length >= 3 && pat.startsWith("/") && pat.endsWith("/")) {
    return safeRegexTest(pat.slice(1, -1), rawText);
  }
  const lowerText = rawText.toLowerCase();
  const normText = normalizeMatchText(rawText);
  const terms = pat
    .split(/[,;|]/)
    .map((t) => t.trim())
    .filter(Boolean);
  for (const t of terms) {
    if (lowerText.includes(t.toLowerCase())) return true;
    const nt = normalizeMatchText(t);
    if (nt && termMatches(normText, nt)) return true;
  }
  return false;
}

export function matchBankBookingRule(
  rules: readonly BankBookingRuleInput[],
  tx: {
    partner_name: string;
    partner_iban: string | null;
    type: string;
    reference: string;
    amount_cents: number;
  },
  filter: "specific" | "catchall" | "all" = "all",
): BankBookingRuleInput | null {
  if (!rules.length) return null;
  const dir: "in" | "out" = tx.amount_cents > 0 ? "in" : "out";
  const txIban = (tx.partner_iban ?? "").replaceAll(" ", "").toUpperCase();
  const txType = tx.type.trim().toLowerCase();

  const ordered = [...rules]
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => {
      if (r.active === 0) return false;
      const spec = isSpecificBankRule(r);
      if (filter === "specific" && !spec) return false;
      if (filter === "catchall" && spec) return false;
      return true;
    })
    .sort((a, b) => (a.r.priority ?? 100) - (b.r.priority ?? 100) || a.idx - b.idx);

  for (const { r } of ordered) {
    const rDir = r.direction ?? "any";
    if (rDir !== "any" && rDir !== dir) continue;

    const mode: BankRuleMatchMode = r.partner_match_mode === "regex" ? "regex" : "contains";
    if (r.partner_name_pattern?.trim()) {
      if (!textMatchesPattern(tx.partner_name, r.partner_name_pattern, mode)) continue;
    }
    if (r.partner_iban?.trim()) {
      const ruleIban = r.partner_iban.replaceAll(" ", "").toUpperCase();
      if (!txIban || (txIban !== ruleIban && !txIban.includes(ruleIban))) continue;
    }
    if (r.payment_reference_pattern?.trim()) {
      if (!textMatchesPattern(tx.reference, r.payment_reference_pattern, mode)) continue;
    }
    if (r.transaction_type?.trim()) {
      const want = r.transaction_type.trim().toLowerCase();
      if (!txType.includes(want)) continue;
    }
    return r;
  }
  return null;
}

export function renderBookingText(
  template: string | null | undefined,
  tx: {
    partner_name: string;
    reference: string;
    type?: string;
    booking_date?: string;
    partner_iban?: string | null;
  },
): string {
  const tpl = (template ?? "").trim();
  if (!tpl) {
    return [tx.partner_name, tx.reference].filter(Boolean).join(" ").slice(0, 60);
  }
  const date = tx.booking_date ?? "";
  const rendered = tpl
    .replaceAll("{partner}", tx.partner_name ?? "")
    .replaceAll("{reference}", tx.reference ?? "")
    .replaceAll("{type}", tx.type ?? "")
    .replaceAll("{date}", date)
    .replaceAll("{month}", date.slice(0, 7))
    .replaceAll("{iban}", tx.partner_iban ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return rendered.slice(0, 60);
}

/**
 * Find the best matching active rule for a partner + optional reference/notes text.
 * Scoring prefers exact partner match > direction-specific rule > partner match
 * over reference match > longest matched term > earlier rule.
 */
export function matchDatevRule(
  rules: readonly DatevAccountRule[],
  partner: string,
  reference = "",
  direction?: "inflow" | "outflow",
  categories?: readonly DatevAccountCategory[],
): DatevAccountRule | null {
  const partnerNorm = normalizeMatchText(partner);
  const refNorm = normalizeMatchText(reference);
  if (!partnerNorm && !refNorm) return null;

  let best: DatevAccountRule | null = null;
  let bestScore = -1;

  for (const rule of rules) {
    if (rule.active === 0) continue;
    if (!isValidDatevAccount(rule.account_number)) continue;
    if (categories && !categories.includes(rule.category)) continue;
    if (
      direction &&
      rule.direction !== "any" &&
      rule.direction !== direction
    ) {
      continue;
    }
    const rawPattern = (rule.match_pattern ?? "").trim();
    if (!rawPattern) continue;

    const terms = rawPattern
      .split(/[,;|]/)
      .map(normalizeMatchText)
      .filter(Boolean);
    for (const term of terms) {
      const exactPartner = partnerNorm !== "" && partnerNorm === term;
      const inPartner = exactPartner || termMatches(partnerNorm, term);
      const inRef = !inPartner && termMatches(refNorm, term);
      if (!inPartner && !inRef) continue;

      let score = term.length;
      if (exactPartner) score += 1000;
      else if (inPartner) score += 50;
      if (direction && rule.direction === direction) score += 100;

      if (score > bestScore) {
        bestScore = score;
        best = rule;
      }
    }
  }

  return best;
}

export interface PartnerAccountInfo {
  id?: number;
  name: string;
  type: string;
  datev_account?: string | null;
  default_contra_account?: string | null;
  datev_bu_key?: string | null;
  default_bu_key?: string | null;
}

const LEGAL_SUFFIX_RE =
  /\s+(?:gmbh\s*&\s*co\.?\s*kg|gmbh|ug\s*\(haftungsbeschränkt\)|ug|ag|kg|ohg|gbr|eg|e\.\s*k\.|e\.\s*v\.|inc\.?|ltd\.?|llc|s\.a\.r\.l\.?|s\.à\s*r\.l\.?)\s*$/i;

function stripLegalSuffix(name: string): string {
  return name.replace(LEGAL_SUFFIX_RE, "").trim();
}

/** Match a bank transaction partner against customers/suppliers that have a DATEV account set. */
export function matchPartnerAccount(
  customers: readonly PartnerAccountInfo[],
  partnerName: string,
  direction: "inflow" | "outflow",
): PartnerAccountInfo | null {
  const partnerNorm = normalizeMatchText(partnerName);
  if (!partnerNorm) return null;

  let best: PartnerAccountInfo | null = null;
  let bestScore = -1;

  for (const c of customers) {
    const acc = cleanAccount(c.datev_account) || cleanAccount(c.default_contra_account);
    if (!acc) continue;
    // Direction compatibility: inflows match Kunden (or Debitor accounts 10000-69999),
    // outflows match Lieferanten (or Kreditor/expense accounts).
    const num = Number(acc);
    if (direction === "inflow") {
      const isClient = c.type === "kunde" || c.type === "beides";
      const isDebtor = num >= 10000 && num < 70000;
      if (!isClient && !isDebtor) continue;
    } else {
      const isSupplier = c.type === "lieferant" || c.type === "beides";
      const isCreditorOrExpense = num >= 70000 || num < 10000;
      if (!isSupplier && !isCreditorOrExpense) continue;
    }

    const fullNorm = normalizeMatchText(c.name);
    const coreNorm = normalizeMatchText(stripLegalSuffix(c.name));
    const candidates =
      coreNorm && coreNorm !== fullNorm ? [fullNorm, coreNorm] : [fullNorm];

    for (const cand of candidates) {
      if (!cand) continue;
      if (partnerNorm === cand) {
        const score = 1000 + cand.length;
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
      } else if (
        cand.length >= 4 &&
        (termMatches(partnerNorm, cand) || termMatches(cand, partnerNorm))
      ) {
        const score = cand.length;
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
      }
    }
  }

  return best;
}

/** Resolve Konto (Debitor) for an outgoing revenue invoice. */
export function resolveRevenueAccount(opts: {
  partner: string;
  customerAccount?: string | null;
  rules?: readonly DatevAccountRule[];
}): string | undefined {
  const direct = cleanAccount(opts.customerAccount);
  if (direct) return direct;
  if (opts.rules?.length) {
    const hit = matchDatevRule(opts.rules, opts.partner, "", "inflow", [
      "debitoren",
    ]);
    if (hit) return hit.account_number.trim();
  }
  return undefined;
}

/** Resolve Konto (Kreditor), Gegenkonto (Aufwand), and optional BU override for an incoming invoice. */
export function resolveExpenseAccounts(opts: {
  partner: string;
  notes?: string | null;
  invoiceAccount?: string | null;
  invoiceBuKey?: string | null;
  supplierAccount?: string | null;
  supplierContraAccount?: string | null;
  supplierBuKey?: string | null;
  accountLength?: number;
  rules?: readonly DatevAccountRule[];
}): { account?: string; contraAccount?: string; buKey?: string } {
  const result: { account?: string; contraAccount?: string; buKey?: string } =
    {};

  const accLen = opts.accountLength ?? 4;
  const supAcc = cleanAccount(opts.supplierAccount);
  const supContra = cleanAccount(opts.supplierContraAccount);
  const supBu = cleanBuKey(opts.supplierBuKey);
  const invAcc = cleanAccount(opts.invoiceAccount);
  const invBu = cleanBuKey(opts.invoiceBuKey);

  // Konto (Payables / Kreditor): 5+-digit Personenkonto on supplier, else kreditoren rule.
  if (supAcc && isPersonalAccount(supAcc, accLen)) {
    result.account = supAcc;
  } else if (opts.rules?.length) {
    const kreditorRule = matchDatevRule(
      opts.rules,
      opts.partner,
      "",
      "outflow",
      ["kreditoren"],
    );
    if (kreditorRule) result.account = kreditorRule.account_number.trim();
  }

  // Gegenkonto (Expense / Aufwand): explicit invoice override > supplier default_contra_account > 4-digit Sachkonto on supplier > aufwand rule.
  if (invAcc) {
    result.contraAccount = invAcc;
  } else if (supContra) {
    result.contraAccount = supContra;
  } else if (supAcc && !isPersonalAccount(supAcc, accLen)) {
    result.contraAccount = supAcc;
  } else if (opts.rules?.length) {
    const expenseRule = matchDatevRule(
      opts.rules,
      opts.partner,
      opts.notes ?? "",
      "outflow",
      ["aufwand"],
    );
    if (expenseRule) result.contraAccount = expenseRule.account_number.trim();
  }

  if (invBu) {
    result.buKey = invBu;
  } else if (supContra && supBu) {
    result.buKey = supBu;
  }

  return result;
}

export type BankMatchSource =
  | "manual"
  | "rule"
  | "account_rule"
  | "contact"
  | "private"
  | "skipped"
  | "default";

export interface BankBookingResolution {
  skip: boolean;
  private: boolean;
  contraAccount?: string;
  buKey?: string;
  bookingText?: string;
  matched?: boolean;
  matchSource?: BankMatchSource;
  ruleId?: number;
  ruleName?: string;
  customerId?: number;
}

const isIbanlessTransfer = (b: {
  partner_iban: string | null;
  type: string;
}) => !b.partner_iban && /transfer/i.test(b.type);

const privateNamesList = (setting: string): string[] =>
  setting
    .split(",")
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);

function resolveFromBookingRule(
  rule: BankBookingRuleInput,
  opts: {
    partner_name: string;
    partner_iban: string | null;
    type: string;
    reference: string;
    booking_date?: string;
    explicitBu: string;
    customers?: readonly PartnerAccountInfo[];
    accountLength: number;
  },
): BankBookingResolution | null {
  let contra = cleanAccount(rule.contra_account);
  let bu = opts.explicitBu || cleanBuKey(rule.bu_key);
  const customerId = rule.customer_id ?? undefined;

  if (!contra && customerId != null && opts.customers?.length) {
    const linked = opts.customers.find((c) => c.id === customerId);
    if (linked) {
      const pAcc = cleanAccount(linked.datev_account);
      const pContra = cleanAccount(linked.default_contra_account);
      if (pAcc) {
        contra = pAcc;
        if (!bu && !isPersonalAccount(pAcc, opts.accountLength)) {
          bu = cleanBuKey(linked.default_bu_key ?? linked.datev_bu_key);
        }
      } else if (pContra) {
        contra = pContra;
        if (!bu) bu = cleanBuKey(linked.default_bu_key ?? linked.datev_bu_key);
      }
    }
  }
  if (!contra) return null;
  const bookingText = rule.booking_text_template?.trim()
    ? renderBookingText(rule.booking_text_template, opts)
    : undefined;
  return {
    skip: false,
    private: false,
    contraAccount: contra,
    ...(bu ? { buKey: bu } : {}),
    ...(bookingText ? { bookingText } : {}),
    matched: true,
    matchSource: "rule",
    ...(rule.id != null ? { ruleId: rule.id } : {}),
    ...(rule.name ? { ruleName: rule.name } : {}),
    ...(customerId != null ? { customerId } : {}),
  };
}

/**
 * Resolve Gegenkonto + BU-Schlüssel for an imported bank transaction.
 */
export function resolveBankAccounts(opts: {
  partner_name: string;
  partner_iban: string | null;
  type: string;
  reference: string;
  booking_date?: string;
  amount_cents: number;
  datev_account?: string | null;
  datev_bu_key?: string | null;
  privateAccounts: string;
  accountLength?: number;
  bookingRules?: readonly BankBookingRuleInput[];
  rules?: readonly DatevAccountRule[];
  customers?: readonly PartnerAccountInfo[];
}): BankBookingResolution {
  const direction: "inflow" | "outflow" =
    opts.amount_cents > 0 ? "inflow" : "outflow";
  const accountLength = opts.accountLength ?? 4;

  const explicitAcc = cleanAccount(opts.datev_account);
  const explicitBu = cleanBuKey(opts.datev_bu_key);
  if (explicitAcc) {
    return {
      skip: false,
      private: false,
      contraAccount: explicitAcc,
      ...(explicitBu ? { buKey: explicitBu } : {}),
      matched: true,
      matchSource: "manual",
    };
  }

  if (opts.bookingRules?.length) {
    const rule = matchBankBookingRule(opts.bookingRules, opts, "specific");
    if (rule) {
      const resolved = resolveFromBookingRule(rule, { ...opts, explicitBu, accountLength });
      if (resolved) return resolved;
    }
  }

  if (opts.rules?.length) {
    const rule = matchDatevRule(
      opts.rules,
      opts.partner_name,
      opts.reference,
      direction,
    );
    if (rule) {
      const bu = explicitBu || cleanBuKey(rule.bu_key);
      return {
        skip: false,
        private: rule.category === "privat",
        contraAccount: rule.account_number.trim(),
        ...(bu ? { buKey: bu } : {}),
        matched: true,
        matchSource: "account_rule",
      };
    }
  }

  if (opts.customers?.length) {
    const partner = matchPartnerAccount(
      opts.customers,
      opts.partner_name,
      direction,
    );
    if (partner) {
      const pAcc = cleanAccount(partner.datev_account);
      const pContra = cleanAccount(partner.default_contra_account);
      const partnerBu = cleanBuKey(partner.default_bu_key ?? partner.datev_bu_key);
      if (pAcc) {
        const bu = explicitBu || (!isPersonalAccount(pAcc, accountLength) ? partnerBu : "");
        return {
          skip: false,
          private: false,
          contraAccount: pAcc,
          ...(bu ? { buKey: bu } : {}),
          matched: true,
          matchSource: "contact",
          ...(partner.id != null ? { customerId: partner.id } : {}),
        };
      }
      if (pContra) {
        const bu = explicitBu || partnerBu;
        return {
          skip: false,
          private: false,
          contraAccount: pContra,
          ...(bu ? { buKey: bu } : {}),
          matched: true,
          matchSource: "contact",
          ...(partner.id != null ? { customerId: partner.id } : {}),
        };
      }
    }
  }

  const isPrivate = privateNamesList(opts.privateAccounts).includes(
    opts.partner_name.trim().toLowerCase(),
  );
  if (isPrivate) {
    return {
      skip: false,
      private: true,
      ...(explicitBu ? { buKey: explicitBu } : {}),
      matched: true,
      matchSource: "private",
    };
  }

  if (isIbanlessTransfer(opts)) {
    return { skip: true, private: false, matched: true, matchSource: "skipped" };
  }

  if (opts.bookingRules?.length) {
    const catchAll = matchBankBookingRule(opts.bookingRules, opts, "catchall");
    if (catchAll) {
      const resolved = resolveFromBookingRule(catchAll, { ...opts, explicitBu, accountLength });
      if (resolved) return resolved;
    }
  }

  return {
    skip: false,
    private: false,
    ...(explicitBu ? { buKey: explicitBu } : {}),
    matched: false,
    matchSource: "default",
  };
}

// --- Kontenplan CSV parser ---

export interface ParsedKontenplan {
  accounts: DatevAccountRule[];
  defaults: DatevAccountDefaults;
  warnings: string[];
}

function parseGenericCsv(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

function normHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function normalizeCategory(raw: string): DatevAccountCategory {
  const v = normHeader(raw);
  if (v.startsWith("debitor") || v === "forderung" || v === "forderungen")
    return "debitoren";
  if (v.startsWith("kreditor") || v === "verbindlichkeit") return "kreditoren";
  if (v.startsWith("aufwand") || v === "expense" || v === "kosten")
    return "aufwand";
  if (v.startsWith("ertrag") || v.startsWith("erloes") || v === "revenue")
    return "ertrag";
  if (v.startsWith("privat")) return "privat";
  if (v.startsWith("finanz") || v === "bank" || v === "kasse")
    return "finanzkonto";
  return "sonstige";
}

function normalizeDirection(raw: string): DatevDirection | null {
  const v = normHeader(raw);
  if (v === "inflow" || v === "eingang" || v === "zufluss" || v === "s")
    return "inflow";
  if (v === "outflow" || v === "ausgang" || v === "abfluss" || v === "h")
    return "outflow";
  if (v === "any" || v === "alle" || v === "beide") return "any";
  return null;
}

const DESCRIPTIVE_PARENS =
  /^(allgemein|privatkonto|zahlung\b.*|alt\b.*|opos\b.*|geschäftskonto|skr0[34]|bestandskonto.*)$/i;

function inferDirectionAndPattern(
  category: DatevAccountCategory,
  label: string,
  accountNumber: string,
  notes: string,
  defaults: DatevAccountDefaults,
): { direction: DatevDirection; matchPattern: string; active: number } {
  const lower = label.toLowerCase();
  const notesLower = notes.toLowerCase();

  // Superseded / legacy account definitions (e.g. "Vodafone (alt / OPOS)"):
  // import for documentation/manual use, but mark inactive for auto-matching.
  if (/\(\s*alt\b/i.test(label) || /künftig\b.*\bbuchen/i.test(notesLower)) {
    return {
      direction:
        category === "debitoren" || category === "ertrag"
          ? "inflow"
          : category === "kreditoren" || category === "aufwand"
            ? "outflow"
            : "any",
      matchPattern: "",
      active: 0,
    };
  }

  // Bank / Finanzkonto: sets default bank account, not a Gegenkonto rule.
  if (category === "finanzkonto") {
    if (!defaults.bank) defaults.bank = accountNumber;
    return { direction: "any", matchPattern: "", active: 1 };
  }

  // Sonstige (e.g. Durchlaufende Posten 1590): manual account definition.
  if (category === "sonstige") {
    return { direction: "any", matchPattern: "", active: 1 };
  }

  // General Debitoren fallback (e.g. "Zahlungseingänge (allgemein)" -> 10001).
  if (
    category === "debitoren" &&
    (/allgemein/i.test(lower) || /zahlungseing/i.test(lower))
  ) {
    if (!defaults.receivables) defaults.receivables = accountNumber;
    return { direction: "inflow", matchPattern: "", active: 1 };
  }

  // General Kreditoren fallback (e.g. "0 - 9 Diverse" -> 70000).
  if (
    category === "kreditoren" &&
    (/\bdiverse\b/i.test(lower) || /allgemein/i.test(lower))
  ) {
    if (!defaults.payables) defaults.payables = accountNumber;
    return { direction: "outflow", matchPattern: "", active: 1 };
  }

  // Privat accounts (Privateinlage / Privatentnahme / Steuer-Rücklage).
  if (category === "privat") {
    const isIn = /zahlungseing|einlage|\bvom\b/i.test(lower);
    const isOut = /zahlungsausg|entnahme|\ban\b|rücklage/i.test(lower);
    const direction: DatevDirection =
      isIn && !isOut ? "inflow" : isOut && !isIn ? "outflow" : "any";
    if (direction === "inflow" && !defaults.privateIn) {
      defaults.privateIn = accountNumber;
    } else if (direction === "outflow" && !defaults.privateOut) {
      defaults.privateOut = accountNumber;
    }

    // Extract partner name from phrases like "Zahlungseingänge vom Hauptkonto (Privatkonto)"
    // or "Steuer-Rücklage (Zahlung an Privatkonto)".
    const cleaned = label
      .replace(/\([^)]*\)/g, " ")
      .replace(/zahlungseingänge\s+(vom|von)\s+/i, "")
      .replace(/zahlungsausgänge\s+(an|auf)\s+/i, "")
      .replace(/\s+/g, " ")
      .trim();
    return { direction, matchPattern: cleaned, active: 1 };
  }

  const direction: DatevDirection =
    category === "debitoren" || category === "ertrag"
      ? "inflow"
      : category === "kreditoren" || category === "aufwand"
        ? "outflow"
        : "any";

  // Split "/" aliases and pull non-descriptive parenthetical acronyms/aliases like "(AWS)" / "(OpenAI)".
  const terms: string[] = [];
  const pushTerm = (t: string) => {
    const v = t.trim();
    if (!v) return;
    if (!terms.some((x) => x.toLowerCase() === v.toLowerCase())) terms.push(v);
  };

  for (const part of label.split("/")) {
    const parens: string[] = [];
    const base = part
      .replace(/\(([^)]+)\)/g, (_m, inner: string) => {
        const cleanedInner = inner.trim();
        if (cleanedInner && !DESCRIPTIVE_PARENS.test(cleanedInner)) {
          parens.push(cleanedInner);
        }
        return " ";
      })
      .replace(/\s+/g, " ")
      .trim();
    if (base) {
      const stripped = stripLegalSuffix(base);
      pushTerm(stripped || base);
    }
    for (const p of parens) pushTerm(p);
  }

  return { direction, matchPattern: terms.join(", "), active: 1 };
}

/**
 * Parse a Kontenplan CSV (e.g. `kontenplan_steuerberaterin.csv` or any
 * German/English chart-of-accounts CSV) into account rules + detected defaults.
 */
export function parseKontenplanCsv(csvText: string): ParsedKontenplan {
  const cleanText = csvText.replace(/^\uFEFF/, "");
  const firstLine = cleanText.split(/\r?\n/, 1)[0] ?? "";
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) >
    (firstLine.match(/,/g)?.length ?? 0)
      ? ";"
      : ",";

  const rows = parseGenericCsv(cleanText, sep);
  if (rows.length < 2) {
    throw new Error("CSV enthält keine Konten-Zeilen.");
  }

  const headers = rows[0].map(normHeader);
  const findCol = (aliases: string[]) =>
    headers.findIndex((h) => aliases.includes(h));

  const accountIdx = findCol([
    "gegenkonto",
    "konto",
    "kontonummer",
    "konto_nr",
    "account",
    "account_number",
    "nr",
  ]);
  const nameIdx = findCol([
    "vorgang_lieferant",
    "bezeichnung",
    "name",
    "vorgang",
    "lieferant",
    "beschreibung",
    "label",
  ]);
  const categoryIdx = findCol(["kategorie", "typ", "category", "type"]);
  const buIdx = findCol([
    "buchungsschluessel",
    "bu_schluessel",
    "bu",
    "bu_key",
  ]);
  const patternIdx = findCol([
    "match_pattern",
    "suchbegriffe",
    "muster",
    "pattern",
    "keywords",
  ]);
  const dirIdx = findCol(["direction", "richtung"]);
  const sourceIdx = findCol(["quelle", "source"]);
  const notesIdx = findCol(["hinweis", "notiz", "notes", "bemerkung"]);

  if (accountIdx < 0 || nameIdx < 0) {
    throw new Error(
      "CSV-Spalten fehlen: benötigt werden Kontonummer (z. B. gegenkonto/konto) und Bezeichnung (z. B. vorgang_lieferant/name).",
    );
  }

  const accounts: DatevAccountRule[] = [];
  const defaults: DatevAccountDefaults = {};
  const warnings: string[] = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const cell = (idx: number) => (idx >= 0 ? (r[idx] ?? "").trim() : "");
    const acc = cell(accountIdx);
    const name = cell(nameIdx);
    if (!acc && !name) continue;
    if (!isValidDatevAccount(acc)) {
      warnings.push(`Zeile ${i + 1}: Ungültige Kontonummer „${acc}“ übersprungen.`);
      continue;
    }
    if (!name) {
      warnings.push(`Zeile ${i + 1}: Bezeichnung fehlt für Konto ${acc}, übersprungen.`);
      continue;
    }

    const rawBu = cell(buIdx);
    const buKey = cleanBuKey(rawBu);
    if (rawBu && !buKey) {
      warnings.push(`Zeile ${i + 1}: Ungültiger BU-Schlüssel „${rawBu}“ ignoriert.`);
    }

    const category =
      categoryIdx >= 0 ? normalizeCategory(cell(categoryIdx)) : "sonstige";
    const noteParts = [cell(sourceIdx), cell(notesIdx)].filter(Boolean);
    const notes = noteParts.join(" — ");

    const inferred = inferDirectionAndPattern(
      category,
      name,
      acc,
      notes,
      defaults,
    );
    const explicitDir = dirIdx >= 0 ? normalizeDirection(cell(dirIdx)) : null;
    const explicitPattern = patternIdx >= 0 ? cell(patternIdx) : "";

    accounts.push({
      account_number: acc,
      name,
      category,
      bu_key: buKey,
      match_pattern: patternIdx >= 0 ? explicitPattern : inferred.matchPattern,
      direction: explicitDir ?? inferred.direction,
      notes,
      active: inferred.active,
    });
  }

  return { accounts, defaults, warnings };
}
