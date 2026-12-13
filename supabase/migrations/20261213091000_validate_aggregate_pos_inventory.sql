-- Aggregate every cart's shared ingredients, not only the plain-roti SKUs.
-- No stock, payment or sale rows are changed by this migration.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

CREATE OR REPLACE FUNCTION public.validate_pos_sale_stock(p_location_id UUID, p_items JSONB)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id UUID;
  v_locked_products INTEGER;
  v_required RECORD;
  v_balance public.inventory_balances%ROWTYPE;
BEGIN
  SELECT organization_id INTO v_org_id FROM public.inventory_locations WHERE id = p_location_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lokasi stok tidak dijumpai'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Senarai item jualan tidak sah';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Masukkan 1 hingga 100 item jualan';
  END IF;
  -- Validate text in a separate statement before casting quantities/UUIDs.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) item
    WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR COALESCE(item->>'product_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR COALESCE(item->>'quantity', '') !~ '^[1-9][0-9]{0,3}$'
  ) THEN RAISE EXCEPTION 'Item atau kuantiti jualan tidak sah'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) item
    WHERE (item->>'quantity')::INTEGER > 1000 OR NOT EXISTS (
      SELECT 1 FROM public.products product
      WHERE product.id = (item->>'product_id')::UUID AND product.organization_id = v_org_id
    )
  ) THEN RAISE EXCEPTION 'Item jualan di luar organisasi atau kuantiti tidak sah'; END IF;

  -- Numbering -> product -> recipe -> balance is the shared finalizer lock
  -- order. No document is persisted by generate_pos_number. Product UPDATE
  -- locks block new recipe inserts via FK checks; BOM SHARE locks freeze
  -- quantity/unit/deletion until the finalizer's later deduction completes.
  IF current_user <> 'authenticated' THEN
    PERFORM public.generate_pos_number('TX', v_org_id);
    PERFORM product.id FROM public.products product
    WHERE product.organization_id = v_org_id AND product.id IN (
      SELECT (item->>'product_id')::UUID FROM jsonb_array_elements(p_items) item
    )
    ORDER BY product.id FOR UPDATE OF product;
    GET DIAGNOSTICS v_locked_products = ROW_COUNT;
    IF v_locked_products <> (
      SELECT count(DISTINCT (item->>'product_id')::UUID) FROM jsonb_array_elements(p_items) item
    ) THEN RAISE EXCEPTION 'Item jualan berubah organisasi semasa semakan'; END IF;
    PERFORM bom.id FROM public.product_bom bom
    WHERE bom.product_id IN (
      SELECT (item->>'product_id')::UUID FROM jsonb_array_elements(p_items) item
    )
    ORDER BY bom.product_id, bom.stock_item_id FOR SHARE OF bom;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) item
    JOIN public.product_bom bom ON bom.product_id = (item->>'product_id')::UUID AND bom.auto_deduct
    LEFT JOIN public.stock_items stock ON stock.id = bom.stock_item_id
    WHERE bom.organization_id IS DISTINCT FROM v_org_id
      OR stock.organization_id IS DISTINCT FROM v_org_id
      OR bom.quantity <= 0
  ) THEN RAISE EXCEPTION 'Resipi stok jualan tidak sah'; END IF;

  FOR v_required IN
    SELECT bom.stock_item_id, bom.unit, stock.name,
      sum(bom.quantity * (item->>'quantity')::INTEGER) AS needed
    FROM jsonb_array_elements(p_items) item
    JOIN public.product_bom bom ON bom.product_id = (item->>'product_id')::UUID AND bom.auto_deduct
    JOIN public.stock_items stock ON stock.id = bom.stock_item_id
    GROUP BY bom.stock_item_id, bom.unit, stock.name
    ORDER BY bom.stock_item_id, bom.unit
  LOOP
    -- The authenticated QR-create preflight is read-only. In particular AM
    -- cannot UPDATE ledger balances under RLS, which also governs row locks.
    -- Official SECURITY DEFINER sale finalizers invoke this as their owner and
    -- retain the locks until the atomic sale/stock transaction commits.
    IF current_user = 'authenticated' THEN
      SELECT * INTO v_balance FROM public.inventory_balances
      WHERE location_id = p_location_id AND stock_item_id = v_required.stock_item_id;
    ELSE
      SELECT * INTO v_balance FROM public.inventory_balances
      WHERE location_id = p_location_id AND stock_item_id = v_required.stock_item_id
      FOR UPDATE;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Baki stok belum disediakan: %', v_required.name;
    END IF;
    IF v_balance.organization_id IS DISTINCT FROM v_org_id
      OR v_balance.unit IS DISTINCT FROM v_required.unit THEN
      RAISE EXCEPTION 'Organisasi atau unit baki stok tidak sepadan: %', v_required.name;
    END IF;
    IF v_balance.quantity < v_required.needed THEN
      RAISE EXCEPTION 'Stok tidak mencukupi: % (perlukan % %, baki kiosk % %)',
        v_required.name, v_required.needed, v_required.unit, v_balance.quantity, v_required.unit;
    END IF;
  END LOOP;
END;
$$;
COMMIT;
