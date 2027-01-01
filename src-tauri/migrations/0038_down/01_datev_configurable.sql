DROP INDEX IF EXISTS idx_bank_booking_rules_company_prio;
DROP TABLE IF EXISTS bank_booking_rules;

ALTER TABLE customers DROP COLUMN default_contra_account;

ALTER TABLE settings_organization DROP COLUMN datev_tax_method;
ALTER TABLE settings_organization DROP COLUMN datev_fiscal_year_start;
ALTER TABLE settings_organization DROP COLUMN datev_account_length;
