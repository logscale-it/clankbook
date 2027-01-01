import { describe, expect, test } from "bun:test";
import {
  BASE_DATEV_ACCOUNTS,
  STANDARD_ACCOUNTS_SKR03,
  STANDARD_ACCOUNTS_SKR04,
  isPersonalAccount,
  isValidDatevAccount,
  isValidDatevBuKey,
  matchDatevRule,
  parseDatevAccountDefaults,
  parseKontenplanCsv,
  resolveBankAccounts,
  resolveDatevAccounts,
  resolveExpenseAccounts,
  resolveRevenueAccount,
  serializeDatevAccountDefaults,
} from "../../src/lib/datev/accounts";
import {
  generateDatevBuchungsstapel,
  type DatevBooking,
  type DatevExportOptions,
} from "../../src/lib/csv/datev-csv";

// Real-world fixture matching kontenplan_steuerberaterin.csv
const KONTENPLAN_CSV = `kategorie,vorgang_lieferant,gegenkonto,buchungsschluessel,quelle,hinweis
Debitoren,Zahlungseingänge (allgemein),10001,,Mail 25.11.2026,Laut Vorgabe für zukünftige monatliche Einspiel-Datei
Debitoren,Haider Solutions GmbH & Co KG,10801,,OPOS-Debitoren PDF 24.11.2026,Bestandskonto in DATEV (Kanzlei-Rechnungswesen)
Debitoren,S. A. Liegenschaftsmanagement e. K.,11801,,OPOS-Debitoren PDF 24.11.2026,Bestandskonto in DATEV (Kanzlei-Rechnungswesen)
Privat,Zahlungseingänge vom Hauptkonto (Privatkonto),1890,,Mail 25.11.2026,Privateinlage (SKR03)
Privat,Zahlungsausgänge an Hauptkonto (Privatkonto),1800,,Mail 25.11.2026,Privatentnahme (SKR03)
Privat,Steuer-Rücklage (Zahlung an Privatkonto),1800,,Mail 25.11.2026,Privatentnahme (SKR03)
Aufwand,Miete,4210,9,Mail 25.11.2026,Mit Buchungsschlüssel 9 (19% Vorsteuer)
Aufwand,Vodafone,4920,9,Mail 25.11.2026,Mit Buchungsschlüssel 9 (in OPOS bisher Kreditor 72201)
Ertrag,Cashback,2709,,Mail 25.11.2026,Sonstige betriebliche Erträge (SKR03)
Kreditoren,0 - 9 Diverse,70000,,OPOS-Kreditoren PDF 24.11.2026,Bestandskonto in DATEV
Kreditoren,Amazon / Amazon Web Services (AWS),70101,,Mail 25.11.2026 & OPOS-PDF,Kreditor
Kreditoren,Anthropic / Claude,70102,,Mail 25.11.2026 & OPOS-PDF,Kreditor
Kreditoren,ChatGPT (OpenAI),70301,,Mail 25.11.2026 & OPOS-PDF,Kreditor
Kreditoren,DATEV eG,70401,,Mail 25.11.2026 & OPOS-PDF,Kreditor
Kreditoren,Hetzner Online GmbH,70802,,Mail 25.11.2026 & OPOS-PDF,Kreditor
Kreditoren,Microsoft,71301,,Mail 25.11.2026 & OPOS-PDF,Kreditor
Kreditoren,Starlink,71801,,Mail 25.11.2026,Kreditor
Kreditoren,Vodafone (alt / OPOS),72201,,OPOS-Kreditoren PDF 24.11.2026,Künftig laut Mail auf 4920 mit BU-Schlüssel 9 buchen
Finanzkonto,Bank (Geschäftskonto),1200,,OPOS/Fibu PDFs 24.11.2026,Gegenkonto der Bankbuchungen in DATEV (SKR03)
Sonstige,Durchlaufende Posten,1590,,Fibu 1590 PDF 24.11.2026,Klärungs-/Durchlaufkonto (SKR03)
`;

describe("DATEV standard account definitions and validation", () => {
  test("built-in SKR03 and SKR04 account definitions are valid and unique", () => {
    for (const list of [STANDARD_ACCOUNTS_SKR03, STANDARD_ACCOUNTS_SKR04]) {
      expect(list.length).toBeGreaterThanOrEqual(15);
      const nums = new Set<string>();
      for (const a of list) {
        expect(isValidDatevAccount(a.account_number)).toBe(true);
        expect(a.name.trim().length).toBeGreaterThan(0);
        if (a.bu_key) expect(isValidDatevBuKey(a.bu_key)).toBe(true);
        expect(nums.has(a.account_number)).toBe(false);
        nums.add(a.account_number);
      }
    }
  });

  test("validates account numbers, BU keys, personal accounts, and defaults JSON", () => {
    expect(isValidDatevAccount("1200")).toBe(true);
    expect(isValidDatevAccount("10001")).toBe(true);
    expect(isValidDatevAccount("70101")).toBe(true);
    expect(isValidDatevAccount("123")).toBe(false);
    expect(isValidDatevAccount("1200a")).toBe(false);
    expect(isValidDatevAccount("=1200")).toBe(false);

    expect(isValidDatevBuKey("9")).toBe(true);
    expect(isValidDatevBuKey("40")).toBe(true);
    expect(isValidDatevBuKey("1234")).toBe(false);
    expect(isValidDatevBuKey("a")).toBe(false);

    expect(isPersonalAccount("4900")).toBe(false);
    expect(isPersonalAccount("10801")).toBe(true);
    expect(isPersonalAccount("70101")).toBe(true);

    const parsed = parseDatevAccountDefaults(
      '{"bank":"1200","receivables":"10001","badKey":"9999","payables":"nope"}',
    );
    expect(parsed).toEqual({ bank: "1200", receivables: "10001" });
    expect(serializeDatevAccountDefaults({ bank: "1200", payables: "" })).toBe(
      '{"bank":"1200"}',
    );

    const resolved = resolveDatevAccounts("03", {
      receivables: "10001",
      payables: "70000",
    });
    expect(resolved.bank).toBe(BASE_DATEV_ACCOUNTS["03"].bank);
    expect(resolved.receivables).toBe("10001");
    expect(resolved.payables).toBe("70000");
    expect(resolved.revenue[19]).toBe("8400");
  });
});

describe("Kontenplan CSV parser", () => {
  test("parses kontenplan_steuerberaterin.csv with all rules and detected defaults", () => {
    const parsed = parseKontenplanCsv(KONTENPLAN_CSV);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.accounts).toHaveLength(20);
    expect(parsed.defaults).toEqual({
      bank: "1200",
      receivables: "10001",
      payables: "70000",
      privateIn: "1890",
      privateOut: "1800",
    });

    const byAcc = (num: string) =>
      parsed.accounts.filter((a) => a.account_number === num);

    // Legacy Vodafone creditor (72201) is kept inactive so active Vodafone 4920 BU 9 wins.
    const [oldVodafone] = byAcc("72201");
    expect(oldVodafone.active).toBe(0);
    expect(oldVodafone.match_pattern).toBe("");

    const [newVodafone] = byAcc("4920");
    expect(newVodafone.active).toBe(1);
    expect(newVodafone.bu_key).toBe("9");
    expect(newVodafone.match_pattern).toBe("Vodafone");

    const [aws] = byAcc("70101");
    expect(aws.match_pattern).toBe("Amazon, Amazon Web Services, AWS");

    const [openai] = byAcc("70301");
    expect(openai.match_pattern).toBe("ChatGPT, OpenAI");

    const [haider] = byAcc("10801");
    expect(haider.category).toBe("debitoren");
    expect(haider.direction).toBe("inflow");
    expect(haider.match_pattern).toBe("Haider Solutions");

    // Two distinct 1800 rules (Hauptkonto outflow & Steuer-Rücklage) are both preserved.
    expect(byAcc("1800")).toHaveLength(2);
  });

  test("parses semicolon-separated CSV with UTF-8 BOM and explicit match patterns", () => {
    const csv = `\uFEFFKonto;Bezeichnung;Kategorie;BU;Suchbegriffe;Richtung
4210;Büromiete;Aufwand;9;Vermieter, Miete;Ausgang
2709;Cashback;Ertrag;;Cashback;Eingang
invalid;Kaputt;Aufwand;;;
`;
    const parsed = parseKontenplanCsv(csv);
    expect(parsed.accounts).toHaveLength(2);
    expect(parsed.accounts[0]).toMatchObject({
      account_number: "4210",
      bu_key: "9",
      match_pattern: "Vermieter, Miete",
      direction: "outflow",
    });
    expect(parsed.accounts[1]).toMatchObject({
      account_number: "2709",
      direction: "inflow",
    });
    expect(parsed.warnings).toHaveLength(1);
  });

  test("throws when required columns are missing", () => {
    expect(() => parseKontenplanCsv("foo,bar\n1,2")).toThrow(/CSV-Spalten fehlen/);
  });
});

describe("Account resolution against kontenplan_steuerberaterin.csv", () => {
  const { accounts: rules, defaults } = parseKontenplanCsv(KONTENPLAN_CSV);

  test("resolves all real-world bank transactions accurately", () => {
    const resolve = (o: {
      partner_name: string;
      partner_iban?: string | null;
      type?: string;
      reference?: string;
      amount_cents: number;
      datev_account?: string | null;
      datev_bu_key?: string | null;
    }) =>
      resolveBankAccounts({
        partner_name: o.partner_name,
        partner_iban: o.partner_iban === undefined ? "DE89370400440532013000" : o.partner_iban,
        type: o.type ?? "Debit Transfer",
        reference: o.reference ?? "",
        amount_cents: o.amount_cents,
        datev_account: o.datev_account,
        datev_bu_key: o.datev_bu_key,
        privateAccounts: "",
        rules,
      });

    // Debitoren
    expect(resolve({ partner_name: "Haider Solutions GmbH & Co KG", amount_cents: 500000 })).toMatchObject({
      skip: false, private: false, contraAccount: "10801", matched: true,
    });
    expect(resolve({ partner_name: "S.A. Liegenschaftsmanagement", amount_cents: 250000 })).toMatchObject({
      skip: false, private: false, contraAccount: "11801", matched: true,
    });
    // General inflow -> falls through to defaults.receivables (10001)
    expect(resolve({ partner_name: "Unbekannter Kunde GmbH", amount_cents: 11900 })).toMatchObject({
      skip: false, private: false, matched: false,
    });

    // Privat (even IBAN-less transfers!)
    expect(resolve({ partner_name: "Hauptkonto", partner_iban: null, type: "Credit Transfer", amount_cents: 50000 })).toMatchObject({
      skip: false, private: true, contraAccount: "1890", matched: true,
    });
    expect(resolve({ partner_name: "Hauptkonto", partner_iban: null, type: "Debit Transfer", amount_cents: -100000 })).toMatchObject({
      skip: false, private: true, contraAccount: "1800", matched: true,
    });
    expect(resolve({ partner_name: "Steuer Rücklage", partner_iban: null, type: "Debit Transfer", amount_cents: -80000 })).toMatchObject({
      skip: false, private: true, contraAccount: "1800", matched: true,
    });

    // Unmatched IBAN-less Space transfer stays skipped
    expect(resolve({ partner_name: "Urlaub Space", partner_iban: null, type: "Debit Transfer", amount_cents: -30000 })).toMatchObject({
      skip: true, private: false,
    });

    // Aufwand with BU 9
    expect(resolve({ partner_name: "Vermieter AG", reference: "Miete 11/2026", amount_cents: -60000 })).toMatchObject({
      skip: false, private: false, contraAccount: "4210", buKey: "9", matched: true,
    });
    expect(resolve({ partner_name: "Vodafone GmbH", amount_cents: -4999 })).toMatchObject({
      skip: false, private: false, contraAccount: "4920", buKey: "9", matched: true,
    });

    // Ertrag
    expect(resolve({ partner_name: "N26 Cashback", amount_cents: 450 })).toMatchObject({
      skip: false, private: false, contraAccount: "2709", matched: true,
    });

    // Kreditoren
    expect(resolve({ partner_name: "AWS EMEA SARL", amount_cents: -12000 })).toMatchObject({
      skip: false, private: false, contraAccount: "70101", matched: true,
    });
    expect(resolve({ partner_name: "Amazon EU S.a.r.l.", amount_cents: -4500 })).toMatchObject({
      skip: false, private: false, contraAccount: "70101", matched: true,
    });
    // Short token "AWS" must NOT falsely match "Laws GmbH"
    expect(resolve({ partner_name: "Laws Consulting GmbH", amount_cents: -10000 })).toMatchObject({
      skip: false, private: false, matched: false,
    });
    expect(resolve({ partner_name: "CLAUDE.AI SUBSCRIPTION", amount_cents: -2000 })).toMatchObject({
      skip: false, private: false, contraAccount: "70102", matched: true,
    });
    expect(resolve({ partner_name: "OPENAI *CHATGPT SUBSCR", amount_cents: -2000 })).toMatchObject({
      skip: false, private: false, contraAccount: "70301", matched: true,
    });
    expect(resolve({ partner_name: "DATEV eG", amount_cents: -3500 })).toMatchObject({
      skip: false, private: false, contraAccount: "70401", matched: true,
    });
    expect(resolve({ partner_name: "Hetzner Online GmbH", amount_cents: -1990 })).toMatchObject({
      skip: false, private: false, contraAccount: "70802", matched: true,
    });
    expect(resolve({ partner_name: "Microsoft Ireland", amount_cents: -1500 })).toMatchObject({
      skip: false, private: false, contraAccount: "71301", matched: true,
    });
    expect(resolve({ partner_name: "STARLINK INTERNET", amount_cents: -5000 })).toMatchObject({
      skip: false, private: false, contraAccount: "71801", matched: true,
    });

    // Explicit per-transaction override beats rules and even IBAN-less skip
    expect(resolve({
      partner_name: "Vodafone GmbH",
      partner_iban: null,
      type: "Debit Transfer",
      amount_cents: -5000,
      datev_account: "1590",
    })).toMatchObject({
      skip: false, private: false, contraAccount: "1590", matchSource: "manual",
    });
  });

  test("resolves revenue and expense accounts with precedence rules", () => {
    // Customer explicit Debitor overrides rule
    expect(resolveRevenueAccount({ partner: "Haider Solutions GmbH & Co KG", customerAccount: "10999", rules })).toBe("10999");
    // Rule fallback for Debitor
    expect(resolveRevenueAccount({ partner: "Haider Solutions GmbH & Co KG", rules })).toBe("10801");
    expect(resolveRevenueAccount({ partner: "Neukunde GmbH", rules })).toBeUndefined();

    // Incoming invoice: supplier 5-digit Kreditor -> Konto, invoice 4-digit Sachkonto -> Gegenkonto
    expect(
      resolveExpenseAccounts({
        partner: "Hetzner Online GmbH",
        invoiceAccount: "4940",
        invoiceBuKey: "9",
        supplierAccount: "70802",
        rules,
      }),
    ).toEqual({ account: "70802", contraAccount: "4940", buKey: "9" });

    // Incoming invoice for Vodafone: rule sets expense contraAccount 4920, no Kreditor (72201 is inactive)
    expect(
      resolveExpenseAccounts({ partner: "Vodafone GmbH", rules }),
    ).toEqual({ contraAccount: "4920" });

    // Incoming invoice for Miete matched via notes
    expect(
      resolveExpenseAccounts({ partner: "Hausverwaltung", notes: "Miete Büro", rules }),
    ).toEqual({ contraAccount: "4210" });

    // Supplier with 4-digit direct expense account (no Kreditor)
    expect(
      resolveExpenseAccounts({ partner: "Bürobedarf Shop", supplierAccount: "4930", rules }),
    ).toEqual({ contraAccount: "4930" });
  });

  test("EXTF CSV renders overridden defaults, personal accounts, and bank BU keys", () => {
    const opts: DatevExportOptions = {
      consultantNumber: "419110",
      clientNumber: "10427",
      skr: "03",
      year: 2026,
      generatedAt: new Date(2026, 10, 30, 10, 0, 0, 0),
      accountDefaults: defaults,
    };
    const bookings: DatevBooking[] = [
      // Outgoing invoice to Haider Solutions (Debitor 10801 -> Erlöse 8400)
      { grossCents: 119000, taxRate: 19, date: "2026-11-05", documentNumber: "RE-2026-10", text: "Haider Solutions GmbH & Co KG", kind: "revenue", account: "10801" },
      // Incoming invoice from Hetzner (Kreditor 70802, Aufwand 4940, BU 9)
      { grossCents: 1190, taxRate: 19, date: "2026-11-06", documentNumber: "HZ-99", text: "Hetzner Online GmbH", kind: "expense", account: "70802", contraAccount: "4940" },
      // Bank general inflow (Bank 1200 S -> default receivables 10001)
      { grossCents: 23800, taxRate: 0, date: "2026-11-07", documentNumber: "", text: "Neukunde GmbH", kind: "bank" },
      // Bank Vodafone outflow (Bank 1200 H -> 4920 with BU 9)
      { grossCents: -4999, taxRate: 0, date: "2026-11-08", documentNumber: "", text: "Vodafone GmbH", kind: "bank", contraAccount: "4920", buKey: "9" },
      // Bank Cashback inflow (Bank 1200 S -> 2709)
      { grossCents: 450, taxRate: 0, date: "2026-11-09", documentNumber: "", text: "N26 Cashback", kind: "bank", contraAccount: "2709" },
      // Bank unknown outflow (Bank 1200 H -> default payables 70000)
      { grossCents: -2500, taxRate: 0, date: "2026-11-10", documentNumber: "", text: "Diverse Shop", kind: "bank" },
    ];

    const rows = generateDatevBuchungsstapel(bookings, opts).split("\r\n");
    expect(rows[0].split(";")[10]).toBe("419110");
    expect(rows[0].split(";")[11]).toBe("10427");
    expect(rows[2]).toBe('1190,00;"S";"EUR";;;;10801;8400;;0511;"RE-2026-10";;;"Haider Solutions GmbH & Co KG"');
    expect(rows[3]).toBe('11,90;"H";"EUR";;;;70802;4940;"9";0611;"HZ-99";;;"Hetzner Online GmbH"');
    expect(rows[4]).toBe('238,00;"S";"EUR";;;;1200;10001;;0711;"";;;"Neukunde GmbH"');
    expect(rows[5]).toBe('49,99;"H";"EUR";;;;1200;4920;"9";0811;"";;;"Vodafone GmbH"');
    expect(rows[6]).toBe('4,50;"S";"EUR";;;;1200;2709;;0911;"";;;"N26 Cashback"');
    expect(rows[7]).toBe('25,00;"H";"EUR";;;;1200;70000;;1011;"";;;"Diverse Shop"');
  });

  test("matchDatevRule prefers exact partner match over partial and direction-specific over any", () => {
    const customRules = [
      { account_number: "4900", name: "Generic", category: "aufwand" as const, bu_key: "9", match_pattern: "cloud", direction: "any" as const, active: 1 },
      { account_number: "70101", name: "Cloud Exact", category: "kreditoren" as const, bu_key: "", match_pattern: "cloud", direction: "outflow" as const, active: 1 },
    ];
    const hit = matchDatevRule(customRules, "Cloud", "", "outflow");
    expect(hit?.account_number).toBe("70101");
  });

  test("bank_booking_rules engine supports priority, regex, IBAN, reference, type, direction & template", () => {
    const bookingRules = [
      { id: 1, priority: 10, name: "Miete IBAN", partner_iban: "DE89 3704 0044 0532 0130 00", payment_reference_pattern: "Miete", direction: "out" as const, contra_account: "4210", bu_key: "9", booking_text_template: "Miete Büro {month}", active: 1 },
      { id: 2, priority: 20, name: "AWS Regex", partner_name_pattern: "Amazon|AWS", partner_match_mode: "regex" as const, transaction_type: "Presentment", direction: "out" as const, contra_account: "70101", bu_key: "", active: 1 },
      { id: 3, priority: 900, name: "Alle Eingänge", direction: "in" as const, contra_account: "10001", bu_key: "", active: 1 },
    ];
    const r1 = resolveBankAccounts({
      partner_name: "Pontarius",
      partner_iban: "DE89370400440532013000",
      type: "Direct Debit",
      reference: "Miete 10/2026",
      booking_date: "2026-10-05",
      amount_cents: -83300,
      privateAccounts: "",
      bookingRules,
    });
    expect(r1).toMatchObject({ contraAccount: "4210", buKey: "9", bookingText: "Miete Büro 2026-10", matched: true, matchSource: "rule", ruleId: 1 });

    const r2 = resolveBankAccounts({
      partner_name: "AWS EMEA",
      partner_iban: null,
      type: "Presentment",
      reference: "",
      booking_date: "2026-10-06",
      amount_cents: -9900,
      privateAccounts: "",
      bookingRules,
    });
    expect(r2).toMatchObject({ contraAccount: "70101", matched: true, ruleId: 2 });

    // Catch-all inflow rule yields to contact Debitor 10801 when known, catches unknown customer inflows as 10001
    const rKnown = resolveBankAccounts({
      partner_name: "Haider Solutions GmbH & Co KG",
      partner_iban: "DE11",
      type: "Credit Transfer",
      reference: "RE-1",
      amount_cents: 100000,
      privateAccounts: "",
      bookingRules,
      customers: [{ id: 5, name: "Haider Solutions GmbH & Co KG", type: "kunde", datev_account: "10801" }],
    });
    expect(rKnown).toMatchObject({ contraAccount: "10801", matchSource: "contact", matched: true });

    const rUnknownIn = resolveBankAccounts({
      partner_name: "Neukunde AG",
      partner_iban: "DE22",
      type: "Credit Transfer",
      reference: "RE-2",
      amount_cents: 50000,
      privateAccounts: "",
      bookingRules,
    });
    expect(rUnknownIn).toMatchObject({ contraAccount: "10001", matchSource: "rule", matched: true });
  });
});
