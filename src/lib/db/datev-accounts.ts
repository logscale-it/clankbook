import { api, cloud, resource } from "$lib/cloud";
import {
  cleanAccount,
  cleanBuKey,
  isValidDatevAccount,
  parseDatevAccountDefaults,
  serializeDatevAccountDefaults,
  standardDatevAccounts,
  type DatevAccountDefaults,
  type DatevAccountRule,
} from "$lib/datev/accounts";
import { getDb, safeFields, withTransaction } from "./connection";
import { getOrganizationSettings, saveOrganizationSettings } from "./settings";
import type { DatevAccount } from "./types";

export type CreateDatevAccount = Omit<
  DatevAccount,
  "id" | "created_at" | "updated_at"
>;
export type UpdateDatevAccount = Partial<
  Omit<CreateDatevAccount, "company_id">
>;

const ALLOWED_COLUMNS = [
  "account_number",
  "name",
  "category",
  "bu_key",
  "match_pattern",
  "direction",
  "notes",
  "active",
] as const;

const remote = resource<DatevAccount>("datev-accounts");

export async function listDatevAccounts(
  companyId: number,
): Promise<DatevAccount[]> {
  if (cloud()) return remote.list();
  const db = await getDb();
  return db.select<DatevAccount[]>(
    "SELECT * FROM datev_accounts WHERE company_id = $1 ORDER BY account_number, name, id",
    [companyId],
  );
}

export async function createDatevAccount(
  data: CreateDatevAccount,
): Promise<number> {
  const acc = data.account_number.trim();
  if (!isValidDatevAccount(acc)) {
    throw new Error(`Ungültige DATEV-Kontonummer: ${data.account_number}`);
  }
  const clean = {
    ...data,
    account_number: acc,
    name: data.name.trim(),
    bu_key: cleanBuKey(data.bu_key),
    match_pattern: (data.match_pattern ?? "").trim(),
    notes: (data.notes ?? "").trim(),
    active: data.active === 0 ? 0 : 1,
  };
  if (cloud()) return remote.create(clean);
  const db = await getDb();
  const res = await db.execute(
    `INSERT INTO datev_accounts (company_id, account_number, name, category, bu_key, match_pattern, direction, notes, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      clean.company_id,
      clean.account_number,
      clean.name,
      clean.category,
      clean.bu_key,
      clean.match_pattern,
      clean.direction,
      clean.notes,
      clean.active,
    ],
  );
  return Number(res.lastInsertId ?? 0);
}

export async function updateDatevAccount(
  id: number,
  data: UpdateDatevAccount,
): Promise<void> {
  const patch: UpdateDatevAccount = { ...data };
  if ("account_number" in patch && patch.account_number !== undefined) {
    const acc = patch.account_number.trim();
    if (!isValidDatevAccount(acc)) {
      throw new Error(`Ungültige DATEV-Kontonummer: ${patch.account_number}`);
    }
    patch.account_number = acc;
  }
  if ("bu_key" in patch && patch.bu_key !== undefined) {
    patch.bu_key = cleanBuKey(patch.bu_key);
  }
  if ("name" in patch && patch.name !== undefined) {
    patch.name = patch.name.trim();
  }
  if (cloud()) return remote.update(id, patch);
  const fields = safeFields(patch, ALLOWED_COLUMNS);
  if (fields.length === 0) return;

  const sets = fields.map(([key], i) => `${key} = $${i + 1}`);
  sets.push("updated_at = CURRENT_TIMESTAMP");
  const values = fields.map(([, v]) => v);
  values.push(id);

  const db = await getDb();
  await db.execute(
    `UPDATE datev_accounts SET ${sets.join(", ")} WHERE id = $${values.length}`,
    values,
  );
}

export async function deleteDatevAccount(id: number): Promise<void> {
  if (cloud()) return remote.remove(id);
  const db = await getDb();
  await db.execute("DELETE FROM datev_accounts WHERE id = $1", [id]);
}

export interface ImportAccountsResult {
  created: number;
  updated: number;
}

/**
 * Bulk upsert (or replace) DATEV account definitions from a parsed Kontenplan CSV
 * or SKR standard chart. Optionally merges detected default account overrides.
 */
export async function importDatevAccounts(
  companyId: number,
  accounts: readonly DatevAccountRule[],
  opts?: { replace?: boolean; defaults?: DatevAccountDefaults },
): Promise<ImportAccountsResult> {
  const clean = accounts
    .map((a) => ({
      account_number: cleanAccount(a.account_number),
      name: a.name.trim(),
      category: a.category,
      bu_key: cleanBuKey(a.bu_key),
      match_pattern: (a.match_pattern ?? "").trim(),
      direction: a.direction,
      notes: (a.notes ?? "").trim(),
      active: a.active === 0 ? 0 : 1,
    }))
    .filter((a) => a.account_number && a.name);

  if (cloud()) {
    return api<ImportAccountsResult>("/api/datev-accounts/import", "POST", {
      accounts: clean,
      replace: Boolean(opts?.replace),
      ...(opts?.defaults && Object.keys(opts.defaults).length > 0
        ? { defaults: opts.defaults }
        : {}),
    });
  }

  const res = await withTransaction(async (db) => {
    if (opts?.replace) {
      await db.execute("DELETE FROM datev_accounts WHERE company_id = $1", [
        companyId,
      ]);
    }
    const existing = await db.select<
      { id: number; account_number: string; name: string }[]
    >(
      "SELECT id, account_number, name FROM datev_accounts WHERE company_id = $1",
      [companyId],
    );
    const byKey = new Map<string, number>();
    for (const e of existing) {
      byKey.set(
        `${e.account_number}|${e.name.trim().toLowerCase()}`,
        e.id,
      );
    }

    let created = 0;
    let updated = 0;
    for (const a of clean) {
      const key = `${a.account_number}|${a.name.toLowerCase()}`;
      const hit = byKey.get(key);
      if (hit != null) {
        await db.execute(
          `UPDATE datev_accounts
           SET category = $1, bu_key = $2, match_pattern = $3, direction = $4, notes = $5, active = $6, updated_at = CURRENT_TIMESTAMP
           WHERE id = $7`,
          [
            a.category,
            a.bu_key,
            a.match_pattern,
            a.direction,
            a.notes,
            a.active,
            hit,
          ],
        );
        updated++;
      } else {
        const ins = await db.execute(
          `INSERT INTO datev_accounts (company_id, account_number, name, category, bu_key, match_pattern, direction, notes, active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            companyId,
            a.account_number,
            a.name,
            a.category,
            a.bu_key,
            a.match_pattern,
            a.direction,
            a.notes,
            a.active,
          ],
        );
        byKey.set(key, Number(ins.lastInsertId ?? 0));
        created++;
      }
    }
    return { created, updated };
  });

  if (opts?.defaults && Object.keys(opts.defaults).length > 0) {
    const org = await getOrganizationSettings();
    const merged = {
      ...parseDatevAccountDefaults(org.datev_default_accounts),
      ...opts.defaults,
    };
    await saveOrganizationSettings({
      ...org,
      datev_default_accounts: serializeDatevAccountDefaults(merged),
    });
  }

  return res;
}

/** Seed the company's Kontenplan with the standard SKR03 or SKR04 G/L accounts (idempotent). */
export async function seedStandardDatevAccounts(
  companyId: number,
  skr: "03" | "04",
): Promise<ImportAccountsResult> {
  const rules: DatevAccountRule[] = standardDatevAccounts(skr).map((a) => ({
    ...a,
    match_pattern: "",
    active: 1,
  }));
  return importDatevAccounts(companyId, rules);
}
