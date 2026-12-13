BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

-- The old org-wide policies permit STAFF to bypass the audited stock RPCs.
-- Official application mutations use SECURITY DEFINER sale/receive/transfer/
-- adjustment/count routines; maintenance uses service_role. Preserve their
-- owner/service grants and all existing SELECT scope, but remove direct ledger
-- DML and TRUNCATE from browser roles, including grants inherited from PUBLIC.
-- Do not elevate the movement trigger or grant a new browser write policy.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.inventory_balances, public.stock_movements, public.stock_batches
  FROM PUBLIC, anon, authenticated;

COMMIT;
