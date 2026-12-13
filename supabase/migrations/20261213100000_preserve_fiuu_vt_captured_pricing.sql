BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

-- A captured VT payment owns the price/tender snapshot recorded before SALE.
-- Catalogue edits must never invent cash change or change the paid receipt.
-- Private primitive: only the existing, authorized VT resolvers may call it.
CREATE OR REPLACE FUNCTION public.process_pos_fiuu_vt_snapshot_sale(p_payment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payment public.pos_online_payments%ROWTYPE;
  v_shift public.pos_shifts%ROWTYPE;
  v_shift_id uuid;
  v_snapshot jsonb;
  v_items jsonb := '[]'::jsonb;
  v_line record;
  v_bom record;
  v_balance public.inventory_balances%ROWTYPE;
  v_location uuid;
  v_subtotal numeric;
  v_discount numeric;
  v_total numeric;
  v_cash numeric;
  v_qr numeric;
  v_method public.payment_method;
  v_transaction uuid;
  v_item_id uuid;
  v_movement uuid;
  v_tx_number text;
  v_receipt_number text;
  v_receipt jsonb;
  v_deduction numeric;
  v_count integer;
BEGIN
  SELECT shift_id INTO v_shift_id FROM public.pos_online_payments
  WHERE id = p_payment_id AND provider = 'fiuu_vt';
  SELECT * INTO v_shift FROM public.pos_shifts WHERE id = v_shift_id FOR UPDATE;
  IF NOT FOUND OR v_shift.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Original Fiuu VT shift must be open';
  END IF;
  SELECT * INTO v_payment FROM public.pos_online_payments
  WHERE id = p_payment_id AND provider = 'fiuu_vt'
    AND shift_id = v_shift.id AND branch_id = v_shift.branch_id
    AND organization_id = v_shift.organization_id FOR UPDATE;
  IF NOT FOUND OR v_payment.status NOT IN ('REPORTED', 'QUARANTINED')
    OR v_payment.transaction_id IS NOT NULL OR v_payment.paid_at IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_payment.created_by
      AND organization_id = v_payment.organization_id AND status = 'ACTIVE') THEN
    RAISE EXCEPTION 'Original Fiuu VT sale is not eligible for snapshot posting';
  END IF;

  v_snapshot := v_payment.sale_payload->'pricing_snapshot';
  IF jsonb_typeof(v_snapshot) IS DISTINCT FROM 'array'
    OR jsonb_typeof(v_payment.sale_payload->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Original Fiuu VT pricing snapshot is unavailable';
  END IF;
  IF jsonb_array_length(v_snapshot) NOT BETWEEN 1 AND 100
    OR jsonb_array_length(v_snapshot) <> jsonb_array_length(v_payment.sale_payload->'items')
    OR (SELECT count(DISTINCT item->>'product_id') FROM jsonb_array_elements(v_snapshot) item)
      <> jsonb_array_length(v_snapshot)
    OR (SELECT count(DISTINCT item->>'product_id') FROM jsonb_array_elements(v_payment.sale_payload->'items') item)
      <> jsonb_array_length(v_snapshot) THEN
    RAISE EXCEPTION 'Original Fiuu VT pricing snapshot has duplicate or missing items';
  END IF;
  -- Validate text in a separate statement before any numeric/UUID casts.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_snapshot) item
    WHERE COALESCE(item->>'product_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      OR COALESCE(item->>'quantity', '') !~ '^[1-9][0-9]{0,3}$'
      OR COALESCE(item->>'unit_price', '') !~ '^[0-9]{1,8}([.][0-9]{1,2})?$'
      OR COALESCE(item->>'line_total', '') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$'
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_payment.sale_payload->'items') original
        WHERE original->>'product_id' = item->>'product_id'
          AND original->>'quantity' = item->>'quantity'))
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['subtotal','discount','total','cash_amount','qr_amount']) field
      WHERE COALESCE(v_payment.sale_payload->>field, '') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$') THEN
    RAISE EXCEPTION 'Original Fiuu VT pricing or tender values are malformed';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_snapshot) item
    WHERE (item->>'quantity')::integer > 1000
      OR (item->>'line_total')::numeric <> (item->>'quantity')::integer * (item->>'unit_price')::numeric) THEN
    RAISE EXCEPTION 'Original Fiuu VT line totals do not match';
  END IF;
  SELECT sum((item->>'line_total')::numeric) INTO v_subtotal FROM jsonb_array_elements(v_snapshot) item;
  v_discount := (v_payment.sale_payload->>'discount')::numeric;
  v_total := v_subtotal - v_discount;
  v_cash := (v_payment.sale_payload->>'cash_amount')::numeric;
  v_qr := (v_payment.sale_payload->>'qr_amount')::numeric;
  IF v_payment.sale_payload->>'payment_method' NOT IN ('QR', 'MIXED')
    OR v_payment.sale_payload->>'payment_method' IS NULL
    OR v_total <= 0 OR v_total IS DISTINCT FROM (v_payment.sale_payload->>'total')::numeric
    OR v_subtotal IS DISTINCT FROM (v_payment.sale_payload->>'subtotal')::numeric
    OR v_cash + v_qr <> v_total OR v_qr <= 0 OR v_qr IS DISTINCT FROM v_payment.amount_rm
    OR (v_payment.sale_payload->>'payment_method' = 'QR' AND v_cash <> 0)
    OR (v_payment.sale_payload->>'payment_method' = 'MIXED' AND v_cash <= 0) THEN
    RAISE EXCEPTION 'Original Fiuu VT tender does not match captured amount';
  END IF;
  v_method := (v_payment.sale_payload->>'payment_method')::public.payment_method;

  SELECT id INTO STRICT v_location FROM public.inventory_locations
  WHERE organization_id = v_payment.organization_id AND branch_id = v_payment.branch_id
    AND location_type = 'BRANCH_KIOSK';
  -- Ordinary POS takes the organization/day numbering lock before stock.
  -- Keep that order: stock -> number would deadlock against a successor sale.
  v_tx_number := public.generate_pos_number('TX', v_payment.organization_id);
  v_receipt_number := public.generate_pos_number('RC', v_payment.organization_id);
  PERFORM product.id FROM public.products product
  JOIN jsonb_array_elements(v_snapshot) item ON product.id = (item->>'product_id')::uuid
  WHERE product.organization_id = v_payment.organization_id
  ORDER BY product.id FOR UPDATE OF product;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> jsonb_array_length(v_snapshot) THEN
    RAISE EXCEPTION 'Original Fiuu VT products do not belong to the organization';
  END IF;
  -- Preserve current stock/BOM semantics while preventing concurrent edits.
  PERFORM bom.product_id FROM public.product_bom bom
  JOIN jsonb_array_elements(v_snapshot) item ON bom.product_id = (item->>'product_id')::uuid
  ORDER BY bom.product_id, bom.stock_item_id FOR SHARE OF bom;
  IF EXISTS (SELECT 1 FROM public.product_bom bom
    JOIN jsonb_array_elements(v_snapshot) item ON bom.product_id = (item->>'product_id')::uuid
    LEFT JOIN public.stock_items stock ON stock.id = bom.stock_item_id
    WHERE bom.auto_deduct AND (bom.organization_id IS DISTINCT FROM v_payment.organization_id
      OR stock.organization_id IS DISTINCT FROM v_payment.organization_id)) THEN
    RAISE EXCEPTION 'Fiuu VT stock recipe belongs to another organization';
  END IF;
  FOR v_bom IN
    SELECT bom.stock_item_id, bom.unit, sum(bom.quantity * (item->>'quantity')::integer) AS needed
    FROM jsonb_array_elements(v_snapshot) item
    JOIN public.product_bom bom ON bom.product_id = (item->>'product_id')::uuid AND bom.auto_deduct
    GROUP BY bom.stock_item_id, bom.unit ORDER BY bom.stock_item_id, bom.unit
  LOOP
    SELECT * INTO v_balance FROM public.inventory_balances
    WHERE location_id = v_location AND stock_item_id = v_bom.stock_item_id
      AND organization_id = v_payment.organization_id FOR UPDATE;
    IF NOT FOUND OR v_balance.unit IS DISTINCT FROM v_bom.unit
      OR v_bom.needed <= 0 OR v_balance.quantity < v_bom.needed THEN
      RAISE EXCEPTION 'Stock requires reconciliation before Fiuu VT snapshot posting';
    END IF;
  END LOOP;

  INSERT INTO public.pos_transactions (organization_id, branch_id, shift_id, transaction_number,
    status, subtotal, discount, total, payment_method, cash_amount, qr_amount, change_amount,
    offline_id, synced_at, receipt_email, receipt_phone, created_by)
  VALUES (v_payment.organization_id, v_payment.branch_id, v_shift.id, v_tx_number,
    'COMPLETED', v_subtotal, v_discount, v_total, v_method, v_cash, v_qr, 0,
    NULLIF(v_payment.sale_payload->>'offline_id',''),
    CASE WHEN NULLIF(v_payment.sale_payload->>'offline_id','') IS NOT NULL THEN now() ELSE NULL END,
    NULLIF(v_payment.sale_payload->>'receipt_email',''), NULLIF(v_payment.sale_payload->>'receipt_phone',''),
    v_payment.created_by) RETURNING id INTO v_transaction;
  FOR v_line IN
    SELECT product.id, product.name, product.sku, (item->>'quantity')::integer AS quantity,
      (item->>'unit_price')::numeric AS unit_price, (item->>'line_total')::numeric AS line_total
    FROM jsonb_array_elements(v_snapshot) item
    JOIN public.products product ON product.id = (item->>'product_id')::uuid
    WHERE product.organization_id = v_payment.organization_id ORDER BY product.id
  LOOP
    INSERT INTO public.pos_transaction_items (transaction_id, product_id, product_name, sku, quantity, unit_price, line_total)
    VALUES (v_transaction, v_line.id, v_line.name, v_line.sku, v_line.quantity, v_line.unit_price, v_line.line_total)
    RETURNING id INTO v_item_id;
    v_items := v_items || jsonb_build_object('name',v_line.name,'sku',v_line.sku,
      'quantity',v_line.quantity,'unit_price',v_line.unit_price,'line_total',v_line.line_total);
    FOR v_bom IN SELECT stock_item_id, quantity, unit FROM public.product_bom
      WHERE product_id = v_line.id AND auto_deduct ORDER BY stock_item_id
    LOOP
      v_deduction := v_bom.quantity * v_line.quantity;
      INSERT INTO public.stock_movements (organization_id, movement_type, location_id, stock_item_id,
        quantity, unit, reference_type, reference_id, created_by)
      VALUES (v_payment.organization_id,'SALE_DEDUCT',v_location,v_bom.stock_item_id,
        -v_deduction,v_bom.unit,'pos_transaction',v_transaction,v_payment.created_by)
      RETURNING id INTO v_movement;
      INSERT INTO public.pos_stock_deductions (transaction_id, transaction_item_id, stock_item_id,
        quantity, unit, location_id, movement_id)
      VALUES (v_transaction,v_item_id,v_bom.stock_item_id,v_deduction,v_bom.unit,v_location,v_movement);
    END LOOP;
  END LOOP;
  IF v_cash > 0 THEN
    INSERT INTO public.pos_payments (transaction_id,payment_method,amount) VALUES (v_transaction,'CASH',v_cash);
  END IF;
  INSERT INTO public.pos_payments (transaction_id,payment_method,amount) VALUES (v_transaction,'QR',v_qr);
  v_receipt := jsonb_build_object('transaction_id',v_transaction,'transaction_number',v_tx_number,
    'receipt_number',v_receipt_number,'branch_id',v_payment.branch_id,'items',v_items,
    'subtotal',v_subtotal,'discount',v_discount,'total',v_total,'payment_method',v_method,
    'cash_amount',v_cash,'qr_amount',v_qr,'change_amount',0,'created_at',now());
  INSERT INTO public.pos_receipts (transaction_id,receipt_number,receipt_data)
  VALUES (v_transaction,v_receipt_number,v_receipt);
  UPDATE public.pos_shifts SET total_sales = total_sales + v_total, total_cash = total_cash + v_cash,
    total_qr = total_qr + v_qr, transaction_count = transaction_count + 1, updated_at = now()
  WHERE id = v_shift.id;
  PERFORM public.refresh_pos_daily_summary(v_payment.organization_id,v_payment.branch_id,
    (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date);
  RETURN v_receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.process_pos_fiuu_vt_snapshot_sale(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Keep existing evidence, authorization, serialization, audit and idempotency
-- boundaries. Replace exactly one known processor call in each VT resolver;
-- an unexpected deployed definition aborts the whole migration transaction.
DO $migration$
DECLARE
  v_target regprocedure;
  v_definition text;
  v_call text;
  v_pattern text := '';
  v_token text;
  v_character text;
  v_position integer;
  v_count integer;
  v_expected text := $call$public.process_pos_sale_internal(
    v_payment.created_by,
    v_payment.shift_id,
    v_payment.branch_id,
    v_payment.sale_payload->'items',
    (v_payment.sale_payload->>'payment_method')::payment_method,
    COALESCE((v_payment.sale_payload->>'cash_amount')::NUMERIC, 0),
    COALESCE((v_payment.sale_payload->>'qr_amount')::NUMERIC, 0),
    COALESCE((v_payment.sale_payload->>'discount')::NUMERIC, 0),
    NULLIF(v_payment.sale_payload->>'offline_id', ''),
    NULLIF(v_payment.sale_payload->>'receipt_email', ''),
    NULLIF(v_payment.sale_payload->>'receipt_phone', '')
  )$call$;
BEGIN
  -- SQL editors may normalize pasted source to CRLF while pg_get_functiondef
  -- returns LF. Match exact SQL tokens instead of editor indentation/newlines.
  -- Quoted JSON keys and empty string literals remain indivisible exact tokens.
  FOR v_token IN SELECT parts[1] FROM regexp_matches(v_expected,
    '(''([^'']|'''')*''|[A-Za-z_][A-Za-z_0-9]*|[0-9]+|->>|->|::|[^[:space:]])', 'g') AS token(parts)
  LOOP
    IF v_pattern <> '' THEN v_pattern := v_pattern || '[[:space:]]*'; END IF;
    FOR v_position IN 1..length(v_token) LOOP
      v_character := substr(v_token, v_position, 1);
      IF strpos(chr(92) || '.^$|?*+(){}[]', v_character) > 0 THEN
        v_pattern := v_pattern || chr(92);
      END IF;
      v_pattern := v_pattern || v_character;
    END LOOP;
  END LOOP;
  FOREACH v_target IN ARRAY ARRAY[
    'public.fulfill_pos_fiuu_vt_payment(uuid,text,text,numeric,text,text,jsonb,uuid)'::regprocedure,
    'public.resolve_pos_fiuu_vt_provider_error(uuid,uuid,text,text,text)'::regprocedure
  ] LOOP
    v_definition := replace(pg_get_functiondef(v_target), chr(13)||chr(10), chr(10));
    SELECT count(*), min(parts[1]) INTO v_count, v_call
    FROM regexp_matches(v_definition, '(' || v_pattern || ')', 'g') AS matched(parts);
    IF v_count <> 1 OR (SELECT count(*) FROM regexp_matches(v_definition,
      'public[[:space:]]*\.[[:space:]]*process_pos_sale_internal[[:space:]]*\(', 'g')) <> 1 THEN
      RAISE EXCEPTION 'Unexpected VT sale processor definition: %', v_target;
    END IF;
    EXECUTE replace(v_definition, v_call, 'public.process_pos_fiuu_vt_snapshot_sale(v_payment.id)');
  END LOOP;
END;
$migration$;
COMMIT;
