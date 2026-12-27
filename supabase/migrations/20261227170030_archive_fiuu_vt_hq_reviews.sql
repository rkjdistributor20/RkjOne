-- Finance queue visibility only. Provider status, ledger and review evidence
-- retain their original meaning when a case is archived.
ALTER TABLE public.pos_online_payments
 ADD COLUMN fiuu_vt_review_archived_at timestamptz;
