SET LOCAL lock_timeout = '3s';

-- Resolve the AM's authorized branch set independently of the payment rows.
-- has_branch_access still validates the active profile and organization.
ALTER POLICY am_pos_payments_assigned_read ON public.pos_online_payments
 USING (
  (SELECT public.user_role()) IS DISTINCT FROM 'AREA_MANAGER'
  OR branch_id IN (
   SELECT g.branch_id
   FROM public.profile_branch_access g
   WHERE g.profile_id = (SELECT auth.uid()) AND public.has_branch_access(g.branch_id)
  )
 );
