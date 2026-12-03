-- Only delegated kiosk oversight: no changes to roles, POS permissions, or
-- the existing Owner/Admin/AM report and export endpoints.
CREATE SCHEMA IF NOT EXISTS private_rkj;
CREATE TABLE private_rkj.om_kiosk_am_scope (
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  om_id uuid NOT NULL REFERENCES public.profiles(id),
  am_id uuid NOT NULL REFERENCES public.profiles(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, om_id, am_id),
  CHECK (om_id <> am_id)
);
ALTER TABLE private_rkj.om_kiosk_am_scope ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private_rkj.om_kiosk_am_scope FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.read_om_kiosk_dashboard(
  p_am_id uuid DEFAULT NULL, p_branch_id uuid DEFAULT NULL,
  p_from date DEFAULT NULL, p_to date DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $dashboard$
DECLARE
  v_actor uuid := auth.uid();
  v_org uuid;
  v_today date := (statement_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  v_from date;
  v_to date;
  v_start timestamptz;
  v_end timestamptz;
  v_ams uuid[];
  v_branches uuid[];
  v_result jsonb;
BEGIN
  SELECT profile.organization_id INTO v_org
  FROM public.profiles profile
  WHERE profile.id = v_actor AND profile.status = 'ACTIVE' AND profile.role = 'OPERATION_MANAGER';
  IF v_org IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Tiada akses dashboard OM';
  END IF;

  SELECT ARRAY(
    SELECT p.id FROM private_rkj.om_kiosk_am_scope g
    JOIN public.profiles p ON p.id = g.am_id AND p.organization_id = g.organization_id
      AND p.status = 'ACTIVE' AND p.role = 'AREA_MANAGER'
    WHERE g.organization_id = v_org AND g.om_id = v_actor
    ORDER BY p.id
  ) INTO v_ams;
  IF p_am_id IS NOT NULL AND NOT p_am_id = ANY(v_ams) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'AM di luar skop OM';
  END IF;
  SELECT ARRAY(
    SELECT DISTINCT b.id FROM public.branches b
    JOIN public.profile_branch_access g ON g.branch_id = b.id AND g.profile_id = ANY(v_ams)
    WHERE b.organization_id = v_org AND b.status = 'ACTIVE'
      AND (p_am_id IS NULL OR g.profile_id = p_am_id)
    ORDER BY b.id
  ) INTO v_branches;
  IF p_branch_id IS NOT NULL AND NOT p_branch_id = ANY(v_branches) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Cawangan di luar skop OM';
  END IF;
  IF cardinality(v_ams) = 0 THEN RETURN NULL; END IF;

  v_from := coalesce(p_from, v_today);
  v_to := coalesce(p_to, v_today);
  IF NOT isfinite(v_from) OR NOT isfinite(v_to) OR v_from < DATE '1900-01-01'
     OR v_to > v_today OR v_from > v_to OR v_to - v_from > 30 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Pilih tempoh sehingga 31 hari MYT';
  END IF;
  v_start := v_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';
  v_end := (v_to + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';

  WITH filters AS MATERIALIZED (
    SELECT b.id, b.branch_code, b.branch_name,
      ARRAY(SELECT p.full_name FROM public.profile_branch_access g
        JOIN public.profiles p ON p.id = g.profile_id AND p.organization_id = v_org
        WHERE g.branch_id = b.id AND g.profile_id = ANY(v_ams) ORDER BY p.full_name)
        AS managers
    FROM public.branches b WHERE b.organization_id = v_org AND b.id = ANY(v_branches)
  ), scope AS MATERIALIZED (
    SELECT * FROM filters WHERE p_branch_id IS NULL OR id = p_branch_id
  ), rollups AS MATERIALIZED (
    SELECT r.branch_id, sum(r.total_sales) AS recorded, sum(r.total_cash) AS cash,
      sum(r.total_qr) AS confirmed_qr, sum(r.transaction_count) AS transactions
    FROM public.read_myt_pos_rollups(v_org, ARRAY(SELECT id FROM scope), v_from, v_to) r
    JOIN scope b ON b.id = r.branch_id
    GROUP BY r.branch_id
  ), qr_review AS MATERIALIZED (
    SELECT p.branch_id, count(*) AS attempts
    FROM public.pos_online_payments p JOIN scope b ON b.id = p.branch_id
    WHERE p.organization_id = v_org AND p.created_at >= v_start AND p.created_at < v_end
      AND (p.status IN ('PENDING','REPORTED','QUARANTINED') OR p.fiuu_vt_review_required)
      AND NOT EXISTS (SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id = p.shift_id)
    GROUP BY p.branch_id
  ), kiosk AS MATERIALIZED (
    SELECT l.id, l.branch_id FROM public.inventory_locations l JOIN scope b ON b.id = l.branch_id
    WHERE l.organization_id = v_org AND l.location_type = 'BRANCH_KIOSK' AND l.is_active
  ), current_stock AS MATERIALIZED (
    SELECT k.branch_id, jsonb_agg(jsonb_build_object(
      'item_code',si.item_code,'name',si.name,'category',si.category,
      'base_unit',si.base_unit,'pack_unit',si.pack_unit,'pack_quantity',si.pack_quantity,
      'quantity',CASE WHEN balance.unit = si.base_unit THEN balance.quantity END,
      'reported_unit',balance.unit,
      'updated_at',balance.updated_at,'min_threshold',si.min_threshold,'critical_threshold',si.critical_threshold
    ) ORDER BY si.category,si.name,si.item_code) AS items
    FROM kiosk k
    JOIN public.stock_items si ON si.organization_id = v_org AND si.status = 'ACTIVE'
     AND si.item_code IN ('ST-PLANTA','ST-KELAPA','ST-KACANG','ST-BENGGALI',
                         'ST-KAYA','ST-BUTTER','ST-PLASTIC-S','ST-PLASTIC-M','ST-PLASTIC-B')
    LEFT JOIN public.inventory_balances balance ON balance.organization_id = v_org
      AND balance.location_id = k.id AND balance.stock_item_id = si.id
    GROUP BY k.branch_id
  ), pending_counts AS MATERIALIZED (
    SELECT k.branch_id,count(*) AS n FROM kiosk k JOIN public.stock_counts c ON c.location_id = k.id
    WHERE c.organization_id = v_org AND c.status = 'PENDING' GROUP BY k.branch_id
  ), inbound AS MATERIALIZED (
    SELECT k.branch_id,count(*) AS n FROM kiosk k JOIN public.stock_transfers t ON t.to_location_id = k.id
    WHERE t.organization_id = v_org AND t.status = 'IN_TRANSIT' GROUP BY k.branch_id
  ), latest_shifts AS MATERIALIZED (
    SELECT DISTINCT ON (s.branch_id) s.* FROM public.pos_operational_shifts s
    JOIN scope b ON b.id = s.branch_id
    WHERE s.organization_id = v_org AND (s.status = 'OPEN'
      OR (coalesce(s.actual_work_ended_at,s.closed_at) >= (v_today::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur')))
    ORDER BY s.branch_id, (s.status = 'OPEN') DESC, s.opened_at DESC, s.id
  ), shift_members AS MATERIALIZED (
    SELECT s.branch_id, jsonb_agg(jsonb_build_object(
      'name',m.full_name,'started_at',m.started_at,'ended_at',m.ended_at,
      'active',(s.status = 'OPEN' AND m.status = 'ACTIVE' AND m.ended_at IS NULL)
    ) ORDER BY m.started_at,m.id) AS members
    FROM latest_shifts s JOIN public.pos_shift_staff_members m
      ON (m.organization_id,m.branch_id,m.shift_id) = (v_org,s.branch_id,s.id)
      AND m.status IN ('ACTIVE','ENDED')
    GROUP BY s.branch_id
  )
  SELECT jsonb_build_object(
    'from',v_from,'to',v_to,'generated_at',statement_timestamp(),
    'managers',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name) ORDER BY p.full_name,p.id),'[]') FROM public.profiles p WHERE p.id = ANY(v_ams)),
    'branches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'code',b.branch_code,'name',b.branch_name)
      ORDER BY b.branch_code),'[]') FROM filters b),
    'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',b.id,'code',b.branch_code,'name',b.branch_name,'managers',b.managers,
      'recorded_sales',CASE WHEN public.has_branch_access(b.id) THEN coalesce(r.recorded,0) END,
      'cash',CASE WHEN public.has_branch_access(b.id) THEN coalesce(r.cash,0) END,
      'confirmed_qr',CASE WHEN public.has_branch_access(b.id) THEN coalesce(r.confirmed_qr,0) END,
      'transactions',CASE WHEN public.has_branch_access(b.id) THEN coalesce(r.transactions,0) END,
      'qr_review_attempts',coalesce(qr.attempts,0),
      'has_kiosk',k.id IS NOT NULL,'stock',coalesce(stock.items,'[]'),
      'pending_counts',CASE WHEN k.id IS NOT NULL THEN coalesce(pc.n,0) END,
      'inbound_transfers',CASE WHEN k.id IS NOT NULL THEN coalesce(i.n,0) END,
      'shift',CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('number',s.shift_number,'status',s.status,
        'opened_at',s.opened_at,'actual_ended_at',s.actual_work_ended_at,'members',coalesce(m.members,'[]')) END
    ) ORDER BY b.branch_code),'[]') FROM scope b
    LEFT JOIN rollups r ON r.branch_id = b.id
    LEFT JOIN qr_review qr ON qr.branch_id = b.id
    LEFT JOIN kiosk k ON k.branch_id = b.id
    LEFT JOIN current_stock stock ON stock.branch_id = b.id
    LEFT JOIN pending_counts pc ON pc.branch_id = b.id
    LEFT JOIN inbound i ON i.branch_id = b.id
    LEFT JOIN latest_shifts s ON s.branch_id = b.id
    LEFT JOIN shift_members m ON m.branch_id = b.id)
  ) INTO v_result;
  RETURN v_result;
END;
$dashboard$;

REVOKE ALL ON FUNCTION public.read_om_kiosk_dashboard(uuid,uuid,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_om_kiosk_dashboard(uuid,uuid,date,date) TO authenticated;
