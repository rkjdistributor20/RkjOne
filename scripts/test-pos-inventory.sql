-- Isolated PostgreSQL regression harness. Run ONLY in local/staging after the
-- inventory migration. All fixtures are new UUIDs and the transaction rolls back.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $tests$
DECLARE
  org UUID := gen_random_uuid();
  other_org UUID := gen_random_uuid();
  location UUID := gen_random_uuid();
  product_a UUID := gen_random_uuid();
  product_b UUID := gen_random_uuid();
  ingredient UUID := gen_random_uuid();
  cart JSONB;
  rejected BOOLEAN;
  passes INTEGER := 0;
BEGIN
  INSERT INTO public.organizations(id, code, name) VALUES
    (org, 'INVTEST-' || org::TEXT, 'Inventory regression fixture'),
    (other_org, 'INVTEST-' || other_org::TEXT, 'Other inventory fixture');
  INSERT INTO public.inventory_locations(id, organization_id, location_type, name)
    VALUES(location, org, 'HQ_WAREHOUSE', 'Isolated inventory fixture');
  INSERT INTO public.products(id, organization_id, sku, name, price) VALUES
    (product_a, org, 'INVTEST-A', 'Ordinary product A', 1),
    (product_b, org, 'INVTEST-B', 'Ordinary product B', 1);
  INSERT INTO public.stock_items(id, organization_id, item_code, name, base_unit)
    VALUES(ingredient, org, 'INVTEST-SHARED', 'Shared ingredient', 'PCS');
  INSERT INTO public.product_bom(organization_id, product_id, stock_item_id, quantity, unit) VALUES
    (org, product_a, ingredient, 1, 'PCS'), (org, product_b, ingredient, 1, 'PCS');
  INSERT INTO public.inventory_balances(organization_id, location_id, stock_item_id, quantity, unit)
    VALUES(org, location, ingredient, 1, 'PCS');
  cart := jsonb_build_array(jsonb_build_object('product_id', product_a, 'quantity', 1),
                           jsonb_build_object('product_id', product_b, 'quantity', 1));

  rejected := false;
  BEGIN PERFORM public.validate_pos_sale_stock(location, cart);
  EXCEPTION WHEN raise_exception THEN rejected := SQLERRM LIKE 'Stok tidak mencukupi:%'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL shared BOM shortage'; END IF;
  passes := passes + 1;

  UPDATE public.inventory_balances SET quantity = 2 WHERE location_id = location;
  PERFORM public.validate_pos_sale_stock(location, cart);
  -- Executable lock evidence; the separate two-session harness verifies the
  -- exact conflicting row/FK operations against native PostgreSQL.
  IF (SELECT count(DISTINCT relation) FROM pg_locks
      WHERE pid = pg_backend_pid() AND granted AND mode = 'RowShareLock'
        AND relation IN ('public.products'::regclass, 'public.product_bom'::regclass,
                         'public.inventory_balances'::regclass)) <> 3 THEN
    RAISE EXCEPTION 'FAIL finalizer product/recipe/balance locks not retained';
  END IF;
  IF (SELECT quantity FROM public.inventory_balances WHERE location_id = location) <> 2 THEN
    RAISE EXCEPTION 'FAIL validator mutated stock';
  END IF;
  passes := passes + 1;

  rejected := false;
  BEGIN PERFORM public.validate_pos_sale_stock(location, jsonb_build_array(
    jsonb_build_object('product_id', product_a, 'quantity', 2),
    jsonb_build_object('product_id', product_a, 'quantity', 1)));
  EXCEPTION WHEN raise_exception THEN rejected := SQLERRM LIKE 'Stok tidak mencukupi:%'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL duplicate cart rows aggregate'; END IF;
  passes := passes + 1;

  DELETE FROM public.inventory_balances WHERE location_id = location;
  rejected := false;
  BEGIN PERFORM public.validate_pos_sale_stock(location, cart);
  EXCEPTION WHEN raise_exception THEN rejected := SQLERRM LIKE 'Baki stok belum disediakan:%'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL missing balance'; END IF;
  passes := passes + 1;

  INSERT INTO public.inventory_balances(organization_id, location_id, stock_item_id, quantity, unit)
    VALUES(org, location, ingredient, 2, 'GRAM');
  rejected := false;
  BEGIN PERFORM public.validate_pos_sale_stock(location, cart);
  EXCEPTION WHEN raise_exception THEN rejected := SQLERRM LIKE 'Organisasi atau unit baki stok%'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL unit mismatch'; END IF;
  passes := passes + 1;

  UPDATE public.inventory_balances SET unit = 'PCS' WHERE location_id = location;
  UPDATE public.products SET organization_id = other_org WHERE id = product_b;
  rejected := false;
  BEGIN PERFORM public.validate_pos_sale_stock(location, cart);
  EXCEPTION WHEN raise_exception THEN rejected := SQLERRM LIKE 'Item jualan di luar organisasi%'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL cross organization'; END IF;
  passes := passes + 1;
  UPDATE public.products SET organization_id = org WHERE id = product_b;

  rejected := false;
  BEGIN PERFORM public.validate_pos_sale_stock(location, jsonb_build_array(
    jsonb_build_object('product_id', product_a, 'quantity', 0)));
  EXCEPTION WHEN raise_exception THEN rejected := SQLERRM LIKE 'Item atau kuantiti%'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL zero quantity'; END IF;
  passes := passes + 1;

  UPDATE public.product_bom SET auto_deduct = false WHERE stock_item_id = ingredient;
  DELETE FROM public.inventory_balances WHERE location_id = location;
  PERFORM public.validate_pos_sale_stock(location, cart);
  passes := passes + 1;
  RAISE NOTICE 'PASS % inventory regression cases (fixtures rolled back)', passes;
END;
$tests$;
ROLLBACK;
