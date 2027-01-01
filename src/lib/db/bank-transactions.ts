import { api, cloud } from "$lib/cloud";
import type { BankTransaction } from "$lib/csv/bank-csv";
import { getDb, withTransaction } from "./connection";
import { yearBounds } from "./dashboard";

export interface ImportResult {
  imported: number;
  duplicates: number;
}

export interface StoredBankTransaction {
  id: number;
  booking_date: string;
  value_date: string | null;
  partner_name: string;
  partner_iban: string | null;
  type: string;
  reference: string;
  account_name: string;
  amount_cents: number;
  datev_account: string | null;
  datev_bu_key: string | null;
}

export async function listBankTransactions(
  companyId: number,
  yearOrRange: number | { from: string; to: string },
): Promise<StoredBankTransaction[]> {
  const isRange = typeof yearOrRange !== "number";
  const from = isRange ? yearOrRange.from : `${yearOrRange}-01-01`;
  const to = isRange ? yearOrRange.to : `${yearOrRange}-12-31`;
  if (cloud()) {
    return api<StoredBankTransaction[]>(
      `/api/bank-transactions?from=${from}&to=${to}`,
    );
  }
  const db = await getDb();
  const [startBound, endBound] = isRange
    ? [from, to]
    : yearBounds(yearOrRange);
  const endOp = isRange ? "<=" : "<";
  return db.select<StoredBankTransaction[]>(
    `SELECT id, booking_date, value_date, partner_name, partner_iban, type,
            reference, account_name, amount_cents, datev_account, datev_bu_key
     FROM bank_transactions
     WHERE company_id = $1 AND booking_date >= $2 AND booking_date ${endOp} $3
     ORDER BY booking_date DESC, id DESC`,
    [companyId, startBound, endBound],
  );
}

export async function updateBankTransactionAccount(
  id: number,
  data: { datev_account: string | null; datev_bu_key: string | null },
): Promise<void> {
  const account = data.datev_account?.trim() || null;
  const buKey = data.datev_bu_key?.trim() || null;
  if (cloud()) {
    await api(`/api/bank-transactions/${id}`, "PATCH", {
      datev_account: account,
      datev_bu_key: buKey,
    });
    return;
  }
  const db = await getDb();
  await db.execute(
    "UPDATE bank_transactions SET datev_account = $1, datev_bu_key = $2 WHERE id = $3",
    [account, buKey, id],
  );
}

/** Inserts parsed statement lines; lines already imported (same import_key) are skipped. */
export async function importBankTransactions(
  companyId: number,
  rows: BankTransaction[],
): Promise<ImportResult> {
  if (cloud())
    return api<ImportResult>("/api/bank-transactions/import", "POST", { rows });
  return withTransaction(async (db) => {
    let imported = 0;
    for (const r of rows) {
      const res = await db.execute(
        `INSERT INTO bank_transactions (company_id, booking_date, value_date, partner_name,
           partner_iban, type, reference, account_name, amount_cents, import_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (company_id, import_key) DO NOTHING`,
        [
          companyId,
          r.booking_date,
          r.value_date,
          r.partner_name,
          r.partner_iban,
          r.type,
          r.reference,
          r.account_name,
          r.amount_cents,
          r.import_key,
        ],
      );
      imported += res.rowsAffected;
    }
    return { imported, duplicates: rows.length - imported };
  });
}
