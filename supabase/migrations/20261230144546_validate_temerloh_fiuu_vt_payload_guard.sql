SET LOCAL lock_timeout = '2s';
ALTER TABLE public.pos_online_payments VALIDATE CONSTRAINT pos_online_payments_fiuu_vt_branch_payload;
