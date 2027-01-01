import { test, expect, describe } from "bun:test";
import "./setup";
import * as companies from "../../src/lib/db/companies";
import * as customers from "../../src/lib/db/customers";
import * as invoices from "../../src/lib/db/invoices";
import * as items from "../../src/lib/db/invoice-items";
import * as ii from "../../src/lib/db/incoming-invoices";
import * as datevAccounts from "../../src/lib/db/datev-accounts";
import * as bankRulesDb from "../../src/lib/db/bank-booking-rules";
import * as bankTx from "../../src/lib/db/bank-transactions";
import * as settings from "../../src/lib/db/settings";
import { getDatevBookingRows } from "../../src/lib/db/datev";
import { parseBankCsv } from "../../src/lib/csv/bank-csv";
import { generateDatevBuchungsstapel } from "../../src/lib/csv/datev-csv";
import {
  parseDatevAccountDefaults,
  parseKontenplanCsv,
} from "../../src/lib/datev/accounts";

let counter = 0;
async function seedCompany() {
  counter++;
  const companyId = await companies.createCompany({
    name: `Co-${counter}`, legal_name: null, street: null, postal_code: null,
    city: null, country_code: "DE", tax_number: null, vat_id: null,
    bank_account_holder: null, bank_iban: null, bank_bic: null, bank_name: null,
  });
  const customerId = await customers.createCustomer({
    company_id: companyId, customer_number: null, name: "Kunde GmbH",
    contact_name: null, email: null, phone: null, street: null,
    postal_code: null, city: null, country_code: "DE",
    vat_id: null, website: null, type: "kunde",
  });
  return { companyId, customerId };
}

async function seedInvoice(
  companyId: number, customerId: number, num: string,
  issueDate: string, status: string,
  lines: { netCents: number; taxRate: number }[],
) {
  const netCents = lines.reduce((s, l) => s + l.netCents, 0);
  const taxCents = lines.reduce(
    (s, l) => s + Math.round((l.netCents * l.taxRate) / 100), 0);
  const invoiceId = await invoices.createInvoice({
    company_id: companyId, customer_id: customerId, project_id: null,
    invoice_number: num, status, issue_date: issueDate,
    due_date: null, service_period_start: null, service_period_end: null,
    currency: "EUR",
    net_cents: netCents, tax_cents: taxCents, gross_cents: netCents + taxCents,
    issuer_name: null, issuer_tax_number: null, issuer_vat_id: null,
    issuer_bank_account_holder: null, issuer_bank_iban: null,
    issuer_bank_bic: null, issuer_bank_name: null,
    recipient_name: null, recipient_street: null, recipient_postal_code: null,
    recipient_city: null, recipient_country_code: null,
    delivery_date: null, due_surcharge: 0,
    language: "de", legal_country_code: "DE", notes: null, s3_key: null,
  });
  for (let i = 0; i < lines.length; i++) {
    await items.createInvoiceItem({
      invoice_id: invoiceId, project_id: null, time_entry_id: null,
      position: i, description: `Pos ${i}`, quantity: 1, unit: null,
      unit_price_net_cents: lines[i].netCents, tax_rate: lines[i].taxRate,
      line_total_net_cents: lines[i].netCents,
    });
  }
  return invoiceId;
}

describe("getDatevBookingRows", () => {
  test("one revenue booking per invoice and tax rate, gross = net + VAT", async () => {
    const { companyId, customerId } = await seedCompany();
    await seedInvoice(companyId, customerId, "RE-1", "2026-03-05", "sent", [
      { netCents: 100000, taxRate: 19 },
      { netCents: 50000, taxRate: 19 },
      { netCents: 20000, taxRate: 7 },
    ]);

    const rows = await getDatevBookingRows(companyId, 2026);
    expect(rows).toEqual([
      {
        grossCents: 178500, // 150000 net + 28500 VAT
        taxRate: 19,
        date: "2026-03-05",
        documentNumber: "RE-1",
        text: "Kunde GmbH",
        kind: "revenue",
      },
      {
        grossCents: 21400, // 20000 net + 1400 VAT
        taxRate: 7,
        date: "2026-03-05",
        documentNumber: "RE-1",
        text: "Kunde GmbH",
        kind: "revenue",
      },
    ]);
  });

  test("drafts and other years are excluded", async () => {
    const { companyId, customerId } = await seedCompany();
    await seedInvoice(companyId, customerId, "D-1", "2026-01-10", "draft", [
      { netCents: 10000, taxRate: 19 },
    ]);
    await seedInvoice(companyId, customerId, "RE-25", "2025-06-01", "paid", [
      { netCents: 10000, taxRate: 19 },
    ]);

    expect(await getDatevBookingRows(companyId, 2026)).toEqual([]);
  });

  test("incoming invoices become expense bookings with derived tax rate", async () => {
    const { companyId, customerId } = await seedCompany();
    await ii.createIncomingInvoice({
      company_id: companyId, supplier_id: customerId,
      invoice_number: "IN-7", invoice_date: "2026-02-10",
      net_cents: 5000, tax_cents: 950, status: "offen",
      file_name: null, file_type: null, s3_key: null, local_path: null,
      notes: null,
    });

    const rows = await getDatevBookingRows(companyId, 2026);
    expect(rows).toEqual([
      {
        grossCents: 5950,
        taxRate: 19,
        date: "2026-02-10",
        documentNumber: "IN-7",
        text: "Kunde GmbH",
        kind: "expense",
      },
    ]);
  });

  test("non-standard incoming tax rates fall back to 0 (booked gross)", async () => {
    const { companyId, customerId } = await seedCompany();
    await ii.createIncomingInvoice({
      company_id: companyId, supplier_id: customerId,
      invoice_number: null, invoice_date: "2026-04-01",
      net_cents: 10000, tax_cents: 1600, status: "offen", // 16% (2020 rate)
      file_name: null, file_type: null, s3_key: null, local_path: null,
      notes: null,
    });

    const rows = await getDatevBookingRows(companyId, 2026);
    expect(rows).toHaveLength(1);
    expect(rows[0].taxRate).toBe(0);
    expect(rows[0].grossCents).toBe(11600);
    expect(rows[0].documentNumber).toBe("");
  });

  test("Kontenplan CRUD, standard SKR seeding, CSV import, and full DATEV export with overrides", async () => {
    const { companyId } = await seedCompany();

    // Seed standard SKR03 accounts idempotently
    const seeded = await datevAccounts.seedStandardDatevAccounts(companyId, "03");
    expect(seeded.created).toBeGreaterThanOrEqual(15);
    expect(seeded.updated).toBe(0);
    const reseeded = await datevAccounts.seedStandardDatevAccounts(companyId, "03");
    expect(reseeded.created).toBe(0);
    expect(reseeded.updated).toBe(seeded.created);

    // Import real-world Kontenplan CSV (replaces standard list + updates default accounts)
    const csv = `kategorie,vorgang_lieferant,gegenkonto,buchungsschluessel,quelle,hinweis
Debitoren,Zahlungseingänge (allgemein),10001,,Mail 25.11.2026,Allgemein
Debitoren,Haider Solutions GmbH & Co KG,10801,,OPOS,Debitor
Privat,Zahlungseingänge vom Hauptkonto (Privatkonto),1890,,Mail,Privateinlage
Privat,Zahlungsausgänge an Hauptkonto (Privatkonto),1800,,Mail,Privatentnahme
Privat,Steuer-Rücklage (Zahlung an Privatkonto),1800,,Mail,Privatentnahme
Aufwand,Miete,4210,9,Mail,Mit BU 9
Aufwand,Vodafone,4920,9,Mail,Mit BU 9
Ertrag,Cashback,2709,,Mail,Ertrag
Kreditoren,0 - 9 Diverse,70000,,OPOS,Diverse
Kreditoren,Hetzner Online GmbH,70802,,OPOS,Kreditor
Kreditoren,Vodafone (alt / OPOS),72201,,OPOS,Künftig laut Mail auf 4920 mit BU-Schlüssel 9 buchen
Finanzkonto,Bank (Geschäftskonto),1200,,OPOS,Bank
Sonstige,Durchlaufende Posten,1590,,Fibu,Klärung
`;
    const parsed = parseKontenplanCsv(csv);
    const imp = await datevAccounts.importDatevAccounts(companyId, parsed.accounts, {
      replace: true,
      defaults: parsed.defaults,
    });
    expect(imp.created).toBe(13);
    expect(await datevAccounts.listDatevAccounts(companyId)).toHaveLength(13);

    // Manual CRUD check
    const customId = await datevAccounts.createDatevAccount({
      company_id: companyId,
      account_number: "4950",
      name: "Steuerberatung",
      category: "aufwand",
      bu_key: "9",
      match_pattern: "Hempel",
      direction: "outflow",
      notes: "StB",
      active: 1,
    });
    await datevAccounts.updateDatevAccount(customId, { match_pattern: "Hempel, Steuerberatung" });
    await datevAccounts.deleteDatevAccount(customId);

    // Seed customers/suppliers with explicit DATEV accounts
    const haiderId = await customers.createCustomer({
      company_id: companyId, customer_number: null, name: "Haider Solutions GmbH & Co KG",
      contact_name: null, email: null, phone: null, street: null, postal_code: null,
      city: null, country_code: "DE", vat_id: null, website: null, type: "kunde",
      datev_account: "10801", datev_bu_key: null,
    });
    const hetznerId = await customers.createCustomer({
      company_id: companyId, customer_number: null, name: "Hetzner Online GmbH",
      contact_name: null, email: null, phone: null, street: null, postal_code: null,
      city: null, country_code: "DE", vat_id: null, website: null, type: "lieferant",
      datev_account: "70802", datev_bu_key: null,
    });

    // Outgoing invoice -> Debitor 10801
    await seedInvoice(companyId, haiderId, "RE-2026-1", "2026-11-05", "sent", [
      { netCents: 100000, taxRate: 19 },
    ]);

    // Incoming invoice with explicit expense account override (4940) + Kreditor 70802 from supplier
    await ii.createIncomingInvoice({
      company_id: companyId, supplier_id: hetznerId,
      invoice_number: "HZ-1", invoice_date: "2026-11-06",
      net_cents: 1000, tax_cents: 190, status: "bezahlt",
      file_name: null, file_type: null, s3_key: null, local_path: null,
      notes: "Server", datev_account: "4940", datev_bu_key: null,
    });

    // Bank CSV import with various counterparties + per-row override
    const bankCsv = `"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)"
2026-11-07,2026-11-07,"Haider Solutions GmbH & Co KG",DE11,"Credit Transfer","RE-2026-1",Konto,1190.00
2026-11-08,2026-11-08,"Neukunde AG",DE12,"Credit Transfer","Anzahlung",Konto,500.00
2026-11-09,2026-11-09,"Hauptkonto",,"Debit Transfer","",Konto,-1000.00
2026-11-10,2026-11-10,"Steuer Rücklage",,"Debit Transfer","",Konto,-400.00
2026-11-11,2026-11-11,"Urlaub Space",,"Debit Transfer","",Konto,-200.00
2026-11-12,2026-11-12,"Vodafone GmbH",DE13,"Direct Debit","Mobilfunk",Konto,-49.99
2026-11-13,2026-11-13,"N26 Cashback",,"Credit Transfer","",Konto,5.00
2026-11-14,2026-11-14,"Unklarer Posten",DE14,"Debit Transfer","Klärung",Konto,-77.00
`;
    await bankTx.importBankTransactions(companyId, parseBankCsv(bankCsv));
    const storedTxs = await bankTx.listBankTransactions(companyId, 2026);
    const unklar = storedTxs.find((t) => t.partner_name === "Unklarer Posten");
    expect(unklar).toBeDefined();
    await bankTx.updateBankTransactionAccount(unklar!.id, {
      datev_account: "1590",
      datev_bu_key: null,
    });

    const org = await settings.getOrganizationSettings();
    const bookings = await getDatevBookingRows(companyId, 2026);
    const lines = generateDatevBuchungsstapel(bookings, {
      consultantNumber: "419110",
      clientNumber: "10427",
      skr: "03",
      year: 2026,
      generatedAt: new Date(2026, 10, 30, 12, 0, 0),
      accountDefaults: parseDatevAccountDefaults(org.datev_default_accounts),
    }).split("\r\n");

    const dataLines = lines.slice(2, -1);
    expect(dataLines).toEqual([
      '1190,00;"S";"EUR";;;;10801;8400;;0511;"RE-2026-1";;;"Haider Solutions GmbH & Co KG"',
      '11,90;"H";"EUR";;;;70802;4940;"9";0611;"HZ-1";;;"Hetzner Online GmbH"',
      '1190,00;"S";"EUR";;;;1200;10801;;0711;"";;;"Haider Solutions GmbH & Co KG RE-2026-1"',
      '500,00;"S";"EUR";;;;1200;10001;;0811;"";;;"Neukunde AG Anzahlung"',
      '1000,00;"H";"EUR";;;;1200;1800;;0911;"";;;"Hauptkonto"',
      '400,00;"H";"EUR";;;;1200;1800;;1011;"";;;"Steuer Rücklage"',
      '49,99;"H";"EUR";;;;1200;4920;"9";1211;"";;;"Vodafone GmbH Mobilfunk"',
      '5,00;"S";"EUR";;;;1200;2709;;1311;"";;;"N26 Cashback"',
      '77,00;"H";"EUR";;;;1200;1590;;1411;"";;;"Unklarer Posten Klärung"',
    ]);
  });

  test("bank_booking_rules CRUD, contact default_contra_account, and monthly range export", async () => {
    const { companyId } = await seedCompany();
    const ruleId = await bankRulesDb.createBankBookingRule({
      company_id: companyId,
      priority: 10,
      name: "Miete Pontarius",
      partner_name_pattern: "Pontarius",
      partner_match_mode: "contains",
      partner_iban: "",
      payment_reference_pattern: "Miete",
      transaction_type: "",
      direction: "out",
      contra_account: "4210",
      bu_key: "9",
      customer_id: null,
      booking_text_template: "Miete {month}",
      active: 1,
    });
    expect(ruleId).toBeGreaterThan(0);
    await bankRulesDb.updateBankBookingRule(ruleId, { priority: 5 });
    const rules = await bankRulesDb.listBankBookingRules(companyId);
    expect(rules).toHaveLength(1);
    expect(rules[0].priority).toBe(5);

    const vodafoneId = await customers.createCustomer({
      company_id: companyId, customer_number: null, name: "Vodafone GmbH",
      contact_name: null, email: null, phone: null, street: null, postal_code: null,
      city: null, country_code: "DE", vat_id: null, website: null, type: "lieferant",
      datev_account: null, default_contra_account: "4920", datev_bu_key: "9",
    });
    expect(vodafoneId).toBeGreaterThan(0);

    const bankCsv = `"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)"
2026-10-05,2026-10-05,"Pontarius Immobilien",DE11,"Direct Debit","Miete 10/2026",Konto,-833.00
2026-10-08,2026-10-08,"Vodafone GmbH",DE12,"Direct Debit","Mobil",Konto,-49.99
2026-11-01,2026-11-01,"Pontarius Immobilien",DE11,"Direct Debit","Miete 11/2026",Konto,-833.00
`;
    await bankTx.importBankTransactions(companyId, parseBankCsv(bankCsv));

    // Only October rows are included when requesting { from: "2026-10-01", to: "2026-10-31" }
    const octRows = await getDatevBookingRows(companyId, { from: "2026-10-01", to: "2026-10-31" });
    expect(octRows).toHaveLength(2);
    expect(octRows[0]).toMatchObject({ grossCents: -83300, contraAccount: "4210", buKey: "9", text: "Miete 2026-10" });
    expect(octRows[1]).toMatchObject({ grossCents: -4999, contraAccount: "4920", buKey: "9" });

    await bankRulesDb.deleteBankBookingRule(ruleId);
    expect(await bankRulesDb.listBankBookingRules(companyId)).toHaveLength(0);
  });
});
