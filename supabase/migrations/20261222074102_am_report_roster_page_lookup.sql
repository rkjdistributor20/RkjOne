SET LOCAL lock_timeout = '3s';

-- Read published roster candidates once per page under the existing RLS.
-- Keep the exact cashier anchor, overnight boundaries and ambiguity checks.
DO $migration$
DECLARE
 v_definition text := pg_get_functiondef(
  'public.read_operational_report(text,date,date,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text)'::regprocedure);
 v_marker text := E'  rows AS MATERIALIZED (\n';
 v_join text := $before$      FROM public.roster_planned_shifts rp
      JOIN public.staff st ON (st.id, st.organization_id) = (rp.staff_id, v_org) AND st.profile_id = k.cashier_id$before$;
 v_lookup text := $lookup$  report_roster AS MATERIALIZED (
    SELECT rp.branch_id, rp.shift_date, rp.scheduled_start, rp.scheduled_end, st.profile_id AS cashier_id
    FROM public.roster_planned_shifts rp
    JOIN public.staff st ON (st.id, st.organization_id) = (rp.staff_id, v_org)
    JOIN (SELECT DISTINCT k.branch_id, k.cashier_id FROM page k
      WHERE k.shift_id IS NOT NULL AND k.cashier_id IS NOT NULL) requested
      ON (requested.branch_id, requested.cashier_id) = (rp.branch_id, st.profile_id)
    WHERE p_view = 'shifts' AND rp.organization_id = v_org AND rp.status = 'PUBLISHED'
  ),
$lookup$;
 v_filter text := $filter$      WHERE p_view = 'shifts' AND sh.id IS NOT NULL AND (rp.organization_id, rp.branch_id) = (v_org, k.branch_id)
        AND rp.status = 'PUBLISHED' AND rp.shift_date BETWEEN$filter$;
BEGIN
 IF strpos(v_definition, v_marker) = 0 OR strpos(v_definition, v_join) = 0
     OR strpos(v_definition, v_filter) = 0 OR strpos(v_definition, 'report_roster AS MATERIALIZED') > 0 THEN
  RAISE EXCEPTION 'Operational report differs from the reviewed roster definition';
 END IF;
 v_definition := replace(v_definition, v_marker, v_lookup || v_marker);
 v_definition := replace(v_definition, v_join, '      FROM report_roster rp');
 v_definition := replace(v_definition, v_filter,
  E'      WHERE p_view = ''shifts'' AND sh.id IS NOT NULL\n        AND (rp.branch_id, rp.cashier_id) = (k.branch_id, k.cashier_id) AND rp.shift_date BETWEEN');
 EXECUTE v_definition;
END;
$migration$;
