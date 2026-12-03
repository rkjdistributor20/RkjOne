-- Add only the plain Roti Kaya SKUs. Stock movements remain the responsibility
-- of the existing POS sale finalizer; this migration only changes the catalog.
DO $migration$
DECLARE
  v_org_id uuid;
  v_roti public.stock_items%ROWTYPE;
  v_plastic_s uuid;
  v_plastic_m uuid;
  v_variant record;
  v_product public.products%ROWTYPE;
  v_bag_verified boolean;
BEGIN
  SELECT id INTO STRICT v_org_id
  FROM public.organizations
  WHERE code = 'RKJ' AND status = 'ACTIVE';

  SELECT * INTO STRICT v_roti
  FROM public.stock_items
  WHERE organization_id = v_org_id AND item_code = 'ST-PLANTA'
    AND status = 'ACTIVE' AND base_unit = 'PCS'
  FOR SHARE;

  SELECT id INTO STRICT v_plastic_s
  FROM public.stock_items
  WHERE organization_id = v_org_id AND item_code = 'ST-PLASTIC-S'
    AND status = 'ACTIVE' AND base_unit = 'PCS'
  FOR SHARE;

  SELECT id INTO STRICT v_plastic_m
  FROM public.stock_items
  WHERE organization_id = v_org_id AND item_code = 'ST-PLASTIC-M'
    AND status = 'ACTIVE' AND base_unit = 'PCS'
  FOR SHARE;

  -- The factory-pack conversion for ST-PLANTA is 20 PCS in the official
  -- stock catalog. Do not publish the RM35 SKU if that mapping has drifted.
  v_bag_verified := COALESCE(v_roti.pack_unit = 'BAG' AND v_roti.pack_quantity = 20, false);

  FOR v_variant IN
    SELECT *
    FROM (VALUES
      ('PLG-RKK-1', 'Roti Kaya (Kosong) - 1 keping', 2.00, 'Pcs', 71, 1, v_plastic_s,
        'Tolak 1 keping Roti Kaya dan 1 Plastic S'),
      ('PLG-RKK-3', 'Roti Kaya (Kosong) - 3 keping', 5.00, 'Set', 72, 3, v_plastic_m,
        'Tolak 3 keping Roti Kaya dan 1 Plastic M'),
      ('PLG-RKK-BAG', 'Roti Kaya (Kosong) - 1 beg', 35.00, 'Bag', 73, 20, NULL::uuid,
        'Tolak 20 keping Roti Kaya; plastik dibekalkan oleh kilang')
    ) AS v(sku, name, price, sale_unit, sort_order, bread_qty, plastic_id, notes)
    WHERE v.sku <> 'PLG-RKK-BAG' OR v_bag_verified
  LOOP
    INSERT INTO public.products (organization_id, sku, name, category, price, sale_unit, status, sort_order, notes)
    VALUES (v_org_id, v_variant.sku, v_variant.name, 'Pelbagai', v_variant.price, v_variant.sale_unit,
      'ACTIVE', v_variant.sort_order, v_variant.notes)
    ON CONFLICT (organization_id, sku) DO NOTHING;

    SELECT * INTO STRICT v_product
    FROM public.products
    WHERE organization_id = v_org_id AND sku = v_variant.sku
    FOR UPDATE;

    IF v_product.name IS DISTINCT FROM v_variant.name OR v_product.category IS DISTINCT FROM 'Pelbagai'
      OR v_product.price IS DISTINCT FROM v_variant.price OR v_product.sale_unit IS DISTINCT FROM v_variant.sale_unit
      OR v_product.status <> 'ACTIVE' OR v_product.sort_order <> v_variant.sort_order THEN
      RAISE EXCEPTION 'Existing product % does not match the approved new variant', v_variant.sku;
    END IF;

    INSERT INTO public.product_bom (organization_id, product_id, stock_item_id, quantity, unit, min_qty, max_qty, auto_deduct)
    SELECT v_org_id, v_product.id, recipe.stock_item_id, recipe.qty, 'PCS', recipe.qty, recipe.qty, true
    FROM (VALUES (v_roti.id, v_variant.bread_qty), (v_variant.plastic_id, 1)) AS recipe(stock_item_id, qty)
    WHERE recipe.stock_item_id IS NOT NULL
    ON CONFLICT (product_id, stock_item_id) DO NOTHING;

    IF (SELECT count(*) FROM public.product_bom WHERE product_id = v_product.id)
      <> (CASE WHEN v_variant.plastic_id IS NULL THEN 1 ELSE 2 END)
      OR EXISTS (
        SELECT 1
        FROM public.product_bom b
        WHERE b.product_id = v_product.id AND (
          b.organization_id <> v_org_id OR NOT b.auto_deduct OR b.unit <> 'PCS'
          OR NOT (
            (b.stock_item_id = v_roti.id AND b.quantity = v_variant.bread_qty)
            OR (v_variant.plastic_id IS NOT NULL AND b.stock_item_id = v_variant.plastic_id AND b.quantity = 1)
          )
        )
      ) THEN
      RAISE EXCEPTION 'Existing stock recipe for % does not match the approved recipe', v_variant.sku;
    END IF;
  END LOOP;
END;
$migration$;

-- The existing check compares each product separately. These three sizes
-- share bread and can be sold in one cart, so scope the additional aggregate
-- check to carts containing a new size. Older payment recovery is unchanged.
CREATE OR REPLACE FUNCTION public.validate_pos_sale_stock(p_location_id uuid, p_items jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path TO public, pg_temp
AS $function$
DECLARE
  v_line RECORD;
  v_bom RECORD;
  v_balance NUMERIC;
  v_need NUMERIC;
  v_product_name TEXT;
  v_shortage RECORD;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS item
    JOIN products p ON p.id = (item->>'product_id')::uuid
    JOIN inventory_locations l ON l.id = p_location_id AND l.organization_id = p.organization_id
    WHERE p.category = 'Pelbagai' AND p.sku IN ('PLG-RKK-1', 'PLG-RKK-3', 'PLG-RKK-BAG')
  ) THEN
    SELECT needed.item_name, needed.unit, needed.quantity, COALESCE(balance.quantity, 0) AS available
    INTO v_shortage
    FROM (
      SELECT b.stock_item_id, s.name AS item_name, b.unit, SUM(b.quantity * (item->>'quantity')::int) AS quantity
      FROM jsonb_array_elements(p_items) AS item
      JOIN product_bom b ON b.product_id = (item->>'product_id')::uuid AND b.auto_deduct
      JOIN stock_items s ON s.id = b.stock_item_id AND s.organization_id = b.organization_id
      JOIN inventory_locations l ON l.id = p_location_id AND l.organization_id = b.organization_id
      GROUP BY b.stock_item_id, s.name, b.unit
    ) AS needed
    LEFT JOIN inventory_balances balance ON balance.location_id = p_location_id AND balance.stock_item_id = needed.stock_item_id
    WHERE COALESCE(balance.quantity, 0) < needed.quantity
    ORDER BY needed.stock_item_id
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'Stok tidak mencukupi: % (perlukan % %, baki kiosk % %)',
        v_shortage.item_name, v_shortage.quantity, v_shortage.unit, v_shortage.available, v_shortage.unit;
    END IF;
  END IF;

  FOR v_line IN
    SELECT (elem->>'product_id')::uuid AS product_id,
           SUM((elem->>'quantity')::int) AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY 1
  LOOP
    SELECT name INTO v_product_name FROM products WHERE id = v_line.product_id;

    FOR v_bom IN
      SELECT pb.quantity, pb.unit, pb.stock_item_id, si.name AS item_name
      FROM product_bom pb
      JOIN stock_items si ON si.id = pb.stock_item_id
      WHERE pb.product_id = v_line.product_id AND pb.auto_deduct = true
    LOOP
      v_need := v_bom.quantity * v_line.qty;

      SELECT COALESCE(quantity, 0) INTO v_balance
      FROM inventory_balances
      WHERE location_id = p_location_id AND stock_item_id = v_bom.stock_item_id;

      IF v_balance < v_need THEN
        RAISE EXCEPTION 'Stok tidak mencukupi: % — % (perlukan % %, baki kiosk % %)',
          COALESCE(v_product_name, 'Produk'),
          v_bom.item_name,
          v_need,
          v_bom.unit,
          v_balance,
          v_bom.unit;
      END IF;
    END LOOP;
  END LOOP;
END;
$function$;
