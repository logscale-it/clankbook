ALTER TABLE bank_transactions DROP COLUMN datev_bu_key;
ALTER TABLE bank_transactions DROP COLUMN datev_account;
ALTER TABLE incoming_invoices DROP COLUMN datev_bu_key;
ALTER TABLE incoming_invoices DROP COLUMN datev_account;
ALTER TABLE customers DROP COLUMN datev_bu_key;
ALTER TABLE customers DROP COLUMN datev_account;
ALTER TABLE settings_organization DROP COLUMN datev_default_accounts;
DROP INDEX IF EXISTS idx_datev_accounts_company;
DROP TABLE IF EXISTS datev_accounts;
