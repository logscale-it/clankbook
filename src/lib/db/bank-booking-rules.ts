import { cloud, resource } from "$lib/cloud";
import {
  cleanAccount,
  cleanBuKey,
  isValidDatevAccount,
  isValidRegexPattern,
} from "$lib/datev/accounts";
import { getDb, safeFields } from "./connection";
import type { BankBookingRule } from "./types";

export type CreateBankBookingRule = Omit<
  BankBookingRule,
  "id" | "created_at" | "updated_at"
>;
export type UpdateBankBookingRule = Partial<
  Omit<CreateBankBookingRule, "company_id">
>;

const ALLOWED_COLUMNS = [
  "priority",
  "name",
  "partner_name_pattern",
  "partner_match_mode",
  "partner_iban",
  "payment_reference_pattern",
  "transaction_type",
  "direction",
  "contra_account",
  "bu_key",
  "customer_id",
  "booking_text_template",
  "active",
] as const;

const remote = resource<BankBookingRule>("bank-booking-rules");

function validateRuleFields(data: UpdateBankBookingRule, isCreate: boolean) {
  const mode = data.partner_match_mode ?? "contains";
  if (
    mode === "regex" &&
    data.partner_name_pattern?.trim() &&
    !isValidRegexPattern(data.partner_name_pattern.trim())
  ) {
    throw new Error("Ungültiger regulärer Ausdruck im Partner-Muster.");
  }
  if (
    mode === "regex" &&
    data.payment_reference_pattern?.trim() &&
    !isValidRegexPattern(data.payment_reference_pattern.trim())
  ) {
    throw new Error("Ungültiger regulärer Ausdruck im Verwendungszweck.");
  }
  if (
    data.contra_account &&
    data.contra_account.trim() &&
    !isValidDatevAccount(data.contra_account)
  ) {
    throw new Error(`Ungültige DATEV-Kontonummer: ${data.contra_account}`);
  }
  if (isCreate && !data.contra_account?.trim() && data.customer_id == null) {
    throw new Error("Bitte Gegenkonto oder Kontakt angeben.");
  }
}

export async function listBankBookingRules(
  companyId: number,
): Promise<BankBookingRule[]> {
  if (cloud()) return remote.list();
  const db = await getDb();
  return db.select<BankBookingRule[]>(
    `SELECT * FROM bank_booking_rules
     WHERE company_id = $1
     ORDER BY priority ASC, id ASC`,
    [companyId],
  );
}

export async function createBankBookingRule(
  data: CreateBankBookingRule,
): Promise<number> {
  validateRuleFields(data, true);
  const clean = {
    company_id: data.company_id,
    priority: Number.isInteger(data.priority) ? data.priority : 100,
    name: (data.name ?? "").trim(),
    partner_name_pattern: (data.partner_name_pattern ?? "").trim(),
    partner_match_mode: data.partner_match_mode === "regex" ? "regex" : "contains",
    partner_iban: (data.partner_iban ?? "").replaceAll(" ", "").toUpperCase(),
    payment_reference_pattern: (data.payment_reference_pattern ?? "").trim(),
    transaction_type: (data.transaction_type ?? "").trim(),
    direction:
      data.direction === "in" || data.direction === "out" ? data.direction : "any",
    contra_account: cleanAccount(data.contra_account),
    bu_key: cleanBuKey(data.bu_key),
    customer_id: data.customer_id ?? null,
    booking_text_template: (data.booking_text_template ?? "").trim().slice(0, 60),
    active: data.active === 0 ? 0 : 1,
  };
  if (cloud()) return remote.create(clean as any);
  const db = await getDb();
  const res = await db.execute(
    `INSERT INTO bank_booking_rules (
       company_id, priority, name, partner_name_pattern, partner_match_mode,
       partner_iban, payment_reference_pattern, transaction_type, direction,
       contra_account, bu_key, customer_id, booking_text_template, active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      clean.company_id,
      clean.priority,
      clean.name,
      clean.partner_name_pattern,
      clean.partner_match_mode,
      clean.partner_iban,
      clean.payment_reference_pattern,
      clean.transaction_type,
      clean.direction,
      clean.contra_account,
      clean.bu_key,
      clean.customer_id,
      clean.booking_text_template,
      clean.active,
    ],
  );
  return Number(res.lastInsertId ?? 0);
}

export async function updateBankBookingRule(
  id: number,
  data: UpdateBankBookingRule,
): Promise<void> {
  validateRuleFields(data, false);
  const patch: UpdateBankBookingRule = { ...data };
  if (patch.name !== undefined) patch.name = patch.name.trim();
  if (patch.partner_name_pattern !== undefined)
    patch.partner_name_pattern = patch.partner_name_pattern.trim();
  if (patch.partner_iban !== undefined)
    patch.partner_iban = patch.partner_iban.replaceAll(" ", "").toUpperCase();
  if (patch.payment_reference_pattern !== undefined)
    patch.payment_reference_pattern = patch.payment_reference_pattern.trim();
  if (patch.transaction_type !== undefined)
    patch.transaction_type = patch.transaction_type.trim();
  if (patch.contra_account !== undefined)
    patch.contra_account = cleanAccount(patch.contra_account);
  if (patch.bu_key !== undefined) patch.bu_key = cleanBuKey(patch.bu_key);
  if (patch.booking_text_template !== undefined)
    patch.booking_text_template = patch.booking_text_template.trim().slice(0, 60);

  if (cloud()) return remote.update(id, patch);
  const fields = safeFields(patch, ALLOWED_COLUMNS);
  if (fields.length === 0) return;

  const sets = fields.map(([key], i) => `${key} = $${i + 1}`);
  sets.push("updated_at = CURRENT_TIMESTAMP");
  const values = fields.map(([, v]) => v);
  values.push(id);

  const db = await getDb();
  await db.execute(
    `UPDATE bank_booking_rules SET ${sets.join(", ")} WHERE id = $${values.length}`,
    values,
  );
}

export async function deleteBankBookingRule(id: number): Promise<void> {
  if (cloud()) return remote.remove(id);
  const db = await getDb();
  await db.execute("DELETE FROM bank_booking_rules WHERE id = $1", [id]);
}
