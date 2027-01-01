-- Configurable DATEV settings (Sachkontenlänge, Wirtschaftsjahresbeginn, Versteuerungsart),
-- direct expense contra account on contacts (customers), and prioritized bank booking rules.

ALTER TABLE settings_organization ADD COLUMN datev_account_length INTEGER NOT NULL DEFAULT 4 CHECK (datev_account_length BETWEEN 4 AND 8);
ALTER TABLE settings_organization ADD COLUMN datev_fiscal_year_start TEXT NOT NULL DEFAULT '01-01';
ALTER TABLE settings_organization ADD COLUMN datev_tax_method TEXT NOT NULL DEFAULT 'soll' CHECK (datev_tax_method IN ('soll', 'ist'));

ALTER TABLE customers ADD COLUMN default_contra_account TEXT;

CREATE TABLE IF NOT EXISTS bank_booking_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 100,
  name TEXT NOT NULL DEFAULT '',
  partner_name_pattern TEXT NOT NULL DEFAULT '',
  partner_match_mode TEXT NOT NULL DEFAULT 'contains' CHECK (partner_match_mode IN ('contains', 'regex')),
  partner_iban TEXT NOT NULL DEFAULT '',
  payment_reference_pattern TEXT NOT NULL DEFAULT '',
  transaction_type TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'any' CHECK (direction IN ('any', 'in', 'out')),
  contra_account TEXT NOT NULL DEFAULT '',
  bu_key TEXT NOT NULL DEFAULT '',
  customer_id INTEGER REFERENCES customers (id) ON DELETE SET NULL,
  booking_text_template TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_bank_booking_rules_company_prio ON bank_booking_rules (company_id, priority, id);
