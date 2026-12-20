-- DATEV account definitions (Kontenplan & Kontierungsregeln) plus per-partner,
-- per-incoming-invoice, per-bank-transaction account overrides and default accounts.

CREATE TABLE IF NOT EXISTS datev_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  account_number TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'sonstige'
    CHECK (category IN ('debitoren', 'kreditoren', 'aufwand', 'ertrag', 'privat', 'finanzkonto', 'sonstige')),
  bu_key TEXT NOT NULL DEFAULT '',
  match_pattern TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'any' CHECK (direction IN ('any', 'inflow', 'outflow')),
  notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_datev_accounts_company ON datev_accounts (company_id, account_number);

ALTER TABLE settings_organization ADD COLUMN datev_default_accounts TEXT NOT NULL DEFAULT '{}';

ALTER TABLE customers ADD COLUMN datev_account TEXT;
ALTER TABLE customers ADD COLUMN datev_bu_key TEXT;

ALTER TABLE incoming_invoices ADD COLUMN datev_account TEXT;
ALTER TABLE incoming_invoices ADD COLUMN datev_bu_key TEXT;

ALTER TABLE bank_transactions ADD COLUMN datev_account TEXT;
ALTER TABLE bank_transactions ADD COLUMN datev_bu_key TEXT;
