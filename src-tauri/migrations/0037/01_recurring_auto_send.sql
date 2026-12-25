-- Auto-send configuration and last delivery outcome for recurring invoices.
ALTER TABLE recurring_entries ADD COLUMN auto_send INTEGER NOT NULL DEFAULT 0 CHECK (auto_send IN (0, 1));
ALTER TABLE recurring_entries ADD COLUMN send_to TEXT;
ALTER TABLE recurring_entries ADD COLUMN last_send_status TEXT;
ALTER TABLE recurring_entries ADD COLUMN last_send_error TEXT;
