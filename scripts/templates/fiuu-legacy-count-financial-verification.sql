-- __SCRIPT_DESCRIPTION__
BEGIN;
SET LOCAL timezone='UTC';
CREATE OR REPLACE FUNCTION pg_temp.omega___CASE_TAG___snapshot()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public SET timezone='UTC' AS $snapshot$
WITH p AS(SELECT * FROM public.pos_online_payments WHERE id='__PAYMENT_ID__'),
 products AS(SELECT (x->>'product_id')::uuid AS id FROM p,jsonb_array_elements(p.sale_payload->'items')x),
 stocks AS(SELECT DISTINCT b.stock_item_id AS id FROM public.product_bom b WHERE b.product_id IN(SELECT id FROM products)),
 counts AS(SELECT id FROM public.stock_counts WHERE id IN('__SOURCE_COUNT_ID__'::uuid,'__PRIOR_COUNT_ID__'::uuid)),
 sales AS(SELECT t.id FROM p,public.pos_transactions t WHERE t.id=p.transaction_id OR(t.organization_id=p.organization_id AND t.branch_id=p.branch_id AND t.shift_id=p.shift_id AND t.created_at=p.created_at AND t.created_by=p.created_by)),
 parents AS(SELECT id FROM public.pos_fiuu_vt_legacy_count_attributions WHERE payment_id IN(SELECT id FROM p)),
 children AS(SELECT id FROM public.pos_fiuu_vt_legacy_count_allocations WHERE attribution_id IN(SELECT id FROM parents)),
 days AS(SELECT organization_id,branch_id,(created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS day FROM p)
SELECT jsonb_build_object(
 'payment',(SELECT to_jsonb(p) FROM p),
 'shift',(SELECT to_jsonb(s) FROM public.pos_shifts s WHERE id=(SELECT shift_id FROM p)),
 'products',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.products z WHERE id IN(SELECT id FROM products)),
 'bom',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.product_bom z WHERE product_id IN(SELECT id FROM products)),
 'masters',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.stock_items z WHERE id IN(SELECT id FROM stocks)),
 'balances',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.stock_item_id),'[]') FROM public.inventory_balances z WHERE organization_id=(SELECT organization_id FROM p) AND location_id='__KIOSK_LOCATION_ID__' AND stock_item_id IN(SELECT id FROM stocks)),
 'batches',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.stock_batches z WHERE organization_id=(SELECT organization_id FROM p) AND location_id='__KIOSK_LOCATION_ID__' AND stock_item_id IN(SELECT id FROM stocks)),
 'counts',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.stock_counts z WHERE id IN(SELECT id FROM counts)),
 'countItems',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.stock_count_items z WHERE count_id IN(SELECT id FROM counts)),
 'requests',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.approval_requests z WHERE entity_id IN(SELECT id FROM counts)),
 'sourceJournals',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.stock_movements z WHERE reference_id IN(SELECT id FROM counts)),
 'attempts',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_fiuu_vt_attempts z WHERE payment_id IN(SELECT id FROM p)),
 'transactions',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_transactions z WHERE id IN(SELECT id FROM sales)),
 'items',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_transaction_items z WHERE transaction_id IN(SELECT id FROM sales)),
 'receipts',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_receipts z WHERE transaction_id IN(SELECT id FROM sales)),
 'tenders',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_payments z WHERE transaction_id IN(SELECT id FROM sales)),
 'deductions',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_stock_deductions z WHERE transaction_id IN(SELECT id FROM sales)),
 'saleJournals',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.stock_movements z WHERE reference_type='pos_transaction' AND reference_id IN(SELECT id FROM sales)),
 'legacyParents',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_fiuu_vt_legacy_count_attributions z WHERE id IN(SELECT id FROM parents)),
 'legacyChildren',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE id IN(SELECT id FROM children)),
 'correctiveJournals',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.stock_movements z WHERE reference_type='pos_legacy_count_loss_attribution' AND reference_id IN(SELECT id FROM children)),
 'modernAllocations',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_fiuu_vt_count_attributions z WHERE payment_id IN(SELECT id FROM p) OR count_id IN(SELECT id FROM counts)),
 'audits',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.audit_logs z WHERE entity_id IN(SELECT id FROM p UNION SELECT id FROM counts UNION SELECT id FROM public.approval_requests WHERE entity_id IN(SELECT id FROM counts))),
 'daily',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') FROM public.pos_daily_summaries z JOIN days d ON z.organization_id=d.organization_id AND z.branch_id=d.branch_id AND z.summary_date=d.day),
 'operationalDaily',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.summary_date),'[]') FROM public.pos_operational_daily_summaries z JOIN days d ON z.organization_id=d.organization_id AND z.branch_id=d.branch_id AND z.summary_date=d.day),
 'rawMetrics',(SELECT jsonb_build_object('total_sales',coalesce(sum(t.total)FILTER(WHERE t.status='COMPLETED'),0),'total_cash',coalesce(sum(t.cash_amount)FILTER(WHERE t.status='COMPLETED'),0),'total_qr',coalesce(sum(t.qr_amount)FILTER(WHERE t.status='COMPLETED'),0),'transaction_count',count(*)FILTER(WHERE t.status='COMPLETED'),'void_count',count(*)FILTER(WHERE t.status='VOIDED'),'refund_count',count(*)FILTER(WHERE t.status='REFUNDED')) FROM public.pos_transactions t JOIN days d ON t.organization_id=d.organization_id AND t.branch_id=d.branch_id AND(t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date=d.day),
 'operationalMetrics',(SELECT jsonb_build_object('total_sales',coalesce(sum(t.total)FILTER(WHERE t.status='COMPLETED'),0),'total_cash',coalesce(sum(t.cash_amount)FILTER(WHERE t.status='COMPLETED'),0),'total_qr',coalesce(sum(t.qr_amount)FILTER(WHERE t.status='COMPLETED'),0),'transaction_count',count(*)FILTER(WHERE t.status='COMPLETED'),'void_count',count(*)FILTER(WHERE t.status='VOIDED'),'refund_count',count(*)FILTER(WHERE t.status='REFUNDED')) FROM public.pos_operational_transactions t JOIN days d ON t.organization_id=d.organization_id AND t.branch_id=d.branch_id AND(t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date=d.day)
);
$snapshot$;

CREATE OR REPLACE FUNCTION pg_temp.omega___CASE_TAG___post()
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public SET timezone='UTC' AS $guard$
DECLARE
 p_id constant uuid:='__PAYMENT_ID__';
 actor constant uuid:='__FINANCE_ACTOR_ID__';
 source_count constant uuid:='__SOURCE_COUNT_ID__';
 allocations constant jsonb:='__ALLOCATION_VECTOR_JSON__';
 before_row jsonb;after_row jsonb;v_result jsonb;expected_pins jsonb;
 tx uuid;parent uuid;k text;line jsonb;need record;credit jsonb;sale jsonb;old_balance jsonb;new_balance jsonb;
 sum_qty numeric;expected_qty numeric;
BEGIN
 -- Match production official locking order; never hold inventory before numbering.
 PERFORM id FROM public.pos_shifts WHERE id='__ORIGINAL_SHIFT_ID__' FOR UPDATE;
 PERFORM id FROM public.pos_online_payments WHERE id=p_id FOR UPDATE;
 PERFORM id FROM public.pos_fiuu_vt_attempts WHERE payment_id=p_id ORDER BY id FOR UPDATE;
 PERFORM public.generate_pos_number('TX','__ORGANIZATION_ID__');
 PERFORM id FROM public.products WHERE id IN('__FIRST_PRODUCT_ID__','__SECOND_PRODUCT_ID__') ORDER BY id FOR UPDATE;
 PERFORM id FROM public.product_bom WHERE product_id IN('__FIRST_PRODUCT_ID__','__SECOND_PRODUCT_ID__') ORDER BY product_id,stock_item_id,id FOR SHARE;
 PERFORM id FROM public.stock_items WHERE id IN(SELECT stock_item_id FROM public.product_bom WHERE product_id IN('__FIRST_PRODUCT_ID__','__SECOND_PRODUCT_ID__')) ORDER BY id FOR SHARE;
 PERFORM id FROM public.stock_counts WHERE id=source_count FOR UPDATE;
 PERFORM id FROM public.stock_counts WHERE id='__PRIOR_COUNT_ID__' FOR SHARE;
 PERFORM id FROM public.stock_count_items WHERE count_id IN(source_count,'__PRIOR_COUNT_ID__') ORDER BY id FOR SHARE;
 PERFORM id FROM public.approval_requests WHERE entity_id IN(source_count,'__PRIOR_COUNT_ID__') ORDER BY id FOR SHARE;
 PERFORM id FROM public.inventory_balances WHERE location_id='__KIOSK_LOCATION_ID__'
  AND stock_item_id IN(SELECT stock_item_id FROM public.product_bom WHERE product_id IN('__FIRST_PRODUCT_ID__','__SECOND_PRODUCT_ID__')) ORDER BY stock_item_id FOR UPDATE;
 PERFORM id FROM public.stock_batches WHERE location_id='__KIOSK_LOCATION_ID__'
  AND stock_item_id IN(SELECT stock_item_id FROM public.product_bom WHERE product_id IN('__FIRST_PRODUCT_ID__','__SECOND_PRODUCT_ID__')) ORDER BY stock_item_id,production_date,created_at,id FOR UPDATE;
 SELECT snapshot INTO STRICT before_row FROM pg_temp.omega___CASE_TAG___context;
 IF pg_temp.omega___CASE_TAG___snapshot() IS DISTINCT FROM before_row THEN RAISE EXCEPTION 'Reviewed full __CASE_LABEL__ snapshot changed before financial operation'; END IF;
 IF before_row#>>'{payment,status}' IS DISTINCT FROM 'QUARANTINED'
 OR before_row#>>'{payment,provider_order_id}' IS DISTINCT FROM '__ORIGINAL_ORDER__'
 OR before_row#>'{payment,amount_rm}' IS DISTINCT FROM '__GROSS_MYR__'::jsonb
 OR before_row#>>'{payment,created_by}' IS DISTINCT FROM '__ORIGINAL_CASHIER_ID__'
 OR before_row#>>'{payment,branch_id}' IS DISTINCT FROM '__BRANCH_ID__'
 OR before_row#>>'{shift,status}' IS DISTINCT FROM 'CLOSED'
 OR jsonb_array_length(before_row#>'{payment,sale_payload,pricing_snapshot}')<>2
 OR NOT(before_row#>'{payment,sale_payload,pricing_snapshot}' @> '__CAPTURED_PRICING_JSON__'::jsonb)
 THEN RAISE EXCEPTION 'Exact original __CASE_LABEL__ identity/captured basket changed'; END IF;
 expected_pins:=public.prepare_pos_fiuu_vt_legacy_count_attribution(p_id,actor,source_count,allocations);
 v_result:=public.resolve_pos_fiuu_vt_legacy_count_attribution(p_id,actor,source_count,allocations,'__PROVIDER_REFERENCE__',expected_pins,
  'OMEGA reviewed legacy approved request and exact net source losses. Partial accounting attribution Kacang1PCS/Kaya4GRAM; no receiving or witnessed handoff asserted.');
 after_row:=pg_temp.omega___CASE_TAG___snapshot();tx:=(after_row#>>'{payment,transaction_id}')::uuid;
 IF v_result->>'status' IS DISTINCT FROM 'PAID' OR v_result->>'reused' IS DISTINCT FROM 'false' OR tx IS NULL
 OR after_row#>>'{payment,status}' IS DISTINCT FROM 'PAID' OR after_row#>>'{payment,provider_transaction_id}' IS DISTINCT FROM '__PROVIDER_REFERENCE__'
 OR after_row#>>'{payment,gateway_ref}' IS DISTINCT FROM '__PROVIDER_REFERENCE__' OR jsonb_array_length(after_row->'transactions')<>1
 OR jsonb_array_length(after_row->'receipts')<>1 OR jsonb_array_length(after_row->'items')<>2 OR jsonb_array_length(after_row->'tenders')<>1
 OR after_row#>>'{tenders,0,payment_method}' IS DISTINCT FROM 'QR' OR after_row#>'{tenders,0,amount}' IS DISTINCT FROM '__GROSS_MYR__'::jsonb
 OR after_row#>'{transactions,0,total}' IS DISTINCT FROM '__GROSS_MYR__'::jsonb OR after_row#>'{transactions,0,qr_amount}' IS DISTINCT FROM '__GROSS_MYR__'::jsonb
 OR after_row#>'{transactions,0,cash_amount}' IS DISTINCT FROM '0'::jsonb OR after_row#>>'{transactions,0,status}' IS DISTINCT FROM 'COMPLETED'
 OR jsonb_array_length(after_row#>'{receipts,0,receipt_data,items}')<>2
 THEN RAISE EXCEPTION '__CASE_LABEL__ unique sale/receipt/exact QR postcondition failed'; END IF;
 FOREACH k IN ARRAY ARRAY['organization_id','branch_id','shift_id','created_by','created_at'] LOOP
  IF after_row#>ARRAY['transactions','0',k] IS DISTINCT FROM before_row#>ARRAY['payment',k] THEN RAISE EXCEPTION 'Original transaction field mismatch: %',k; END IF;
 END LOOP;
 FOR line IN SELECT value FROM jsonb_array_elements(after_row#>'{receipts,0,receipt_data,items}') LOOP
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(before_row#>'{payment,sale_payload,pricing_snapshot}')o
   WHERE o->'quantity'=line->'quantity' AND o->'unit_price'=line->'unit_price' AND o->'line_total'=line->'line_total') THEN RAISE EXCEPTION 'Captured receipt item mismatch'; END IF;
 END LOOP;
 FOR line IN SELECT value FROM jsonb_array_elements(after_row->'items') LOOP
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(before_row#>'{payment,sale_payload,pricing_snapshot}')o
   WHERE o->>'product_id'=line->>'product_id' AND o->'quantity'=line->'quantity' AND o->'unit_price'=line->'unit_price' AND o->'line_total'=line->'line_total') THEN RAISE EXCEPTION 'Original captured item mismatch'; END IF;
 END LOOP;
 IF after_row#>'{payment,sale_payload}' IS DISTINCT FROM before_row#>'{payment,sale_payload}'
 OR jsonb_array_length(after_row#>'{payment,fiuu_vt_review_evidence,events}')<>jsonb_array_length(before_row#>'{payment,fiuu_vt_review_evidence,events}')+1
 OR (after_row#>'{payment,fiuu_vt_review_evidence,events}')-jsonb_array_length(before_row#>'{payment,fiuu_vt_review_evidence,events}') IS DISTINCT FROM before_row#>'{payment,fiuu_vt_review_evidence,events}'
 THEN RAISE EXCEPTION 'Original basket or complete ordered evidence history changed'; END IF;
 IF (after_row->'shift')-ARRAY['total_qr','total_sales','transaction_count','updated_at'] IS DISTINCT FROM (before_row->'shift')-ARRAY['total_qr','total_sales','transaction_count','updated_at']
 OR(after_row#>>'{shift,total_qr}')::numeric IS DISTINCT FROM(before_row#>>'{shift,total_qr}')::numeric+__GROSS_MYR__
 OR(after_row#>>'{shift,total_sales}')::numeric IS DISTINCT FROM(before_row#>>'{shift,total_sales}')::numeric+__GROSS_MYR__
 OR(after_row#>>'{shift,transaction_count}')::integer IS DISTINCT FROM(before_row#>>'{shift,transaction_count}')::integer+1 THEN RAISE EXCEPTION 'Original closed shift exact increments failed'; END IF;
 FOREACH k IN ARRAY ARRAY['products','bom','masters','counts','countItems','requests','sourceJournals','attempts','modernAllocations'] LOOP
  IF after_row->k IS DISTINCT FROM before_row->k THEN RAISE EXCEPTION 'Immutable source changed: %',k; END IF;
 END LOOP;
 IF jsonb_array_length(after_row->'legacyParents')<>1 OR jsonb_array_length(after_row->'legacyChildren')<>2 OR jsonb_array_length(after_row->'correctiveJournals')<>2 THEN RAISE EXCEPTION 'Exact new allocation vector/journals missing'; END IF;
 parent:=(after_row#>>'{legacyParents,0,id}')::uuid;
 FOR need IN SELECT (i->>'stock_item_id')::uuid AS stock,i->>'unit' AS unit,sum((i->>'quantity')::numeric*(x->>'quantity')::numeric) AS qty
  FROM jsonb_array_elements(before_row->'bom')i JOIN jsonb_array_elements(before_row#>'{payment,sale_payload,items}')x ON i->>'product_id'=x->>'product_id'
  WHERE(i->>'auto_deduct')::boolean GROUP BY i->>'stock_item_id',i->>'unit' LOOP
  SELECT coalesce(sum((d->>'quantity')::numeric),0) INTO sum_qty FROM jsonb_array_elements(after_row->'deductions')d WHERE d->>'stock_item_id'=need.stock::text AND d->>'unit'=need.unit;
  IF sum_qty<>need.qty THEN RAISE EXCEPTION 'Full original BOM deduction mismatch'; END IF;
  SELECT z INTO old_balance FROM jsonb_array_elements(before_row->'balances')z WHERE z->>'stock_item_id'=need.stock::text;
  SELECT z INTO new_balance FROM jsonb_array_elements(after_row->'balances')z WHERE z->>'stock_item_id'=need.stock::text;
  SELECT coalesce(sum((m->>'quantity')::numeric),0) INTO expected_qty FROM jsonb_array_elements(after_row->'correctiveJournals')m WHERE m->>'stock_item_id'=need.stock::text;
  IF(new_balance->>'quantity')::numeric IS DISTINCT FROM(old_balance->>'quantity')::numeric+expected_qty-need.qty THEN RAISE EXCEPTION 'Per-component stock balance mismatch'; END IF;
 END LOOP;
 FOR line IN SELECT value FROM jsonb_array_elements(allocations) LOOP
  SELECT m INTO credit FROM jsonb_array_elements(after_row->'correctiveJournals')m WHERE m->>'stock_item_id'=line->>'stock_item_id';
  IF credit IS NULL OR credit->>'movement_type' IS DISTINCT FROM 'COUNT' OR credit->>'created_by' IS DISTINCT FROM actor::text OR credit->'quantity' IS DISTINCT FROM line->'quantity'
   OR credit->>'unit' IS DISTINCT FROM line->>'unit' OR credit->>'reference_type' IS DISTINCT FROM 'pos_legacy_count_loss_attribution'
   OR credit->>'location_id' IS DISTINCT FROM '__KIOSK_LOCATION_ID__'
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(after_row->'legacyChildren')z WHERE z->>'id'=credit->>'reference_id' AND z->>'stock_item_id'=line->>'stock_item_id' AND z->>'corrective_movement_id'=credit->>'id')
   OR(credit->>'balance_before')::numeric<>0 OR(credit->>'balance_after')::numeric<>(line->>'quantity')::numeric THEN RAISE EXCEPTION 'Exact credited journal failed'; END IF;
  IF(SELECT coalesce(jsonb_agg(z ORDER BY z->>'id'),'[]') FROM jsonb_array_elements(before_row->'batches')z WHERE z->>'stock_item_id'=line->>'stock_item_id') IS DISTINCT FROM
    (SELECT coalesce(jsonb_agg(z ORDER BY z->>'id'),'[]') FROM jsonb_array_elements(after_row->'batches')z WHERE z->>'stock_item_id'=line->>'stock_item_id') THEN RAISE EXCEPTION 'Allocated batches changed'; END IF;
 END LOOP;
 IF jsonb_array_length(after_row->'saleJournals')<>jsonb_array_length(after_row->'deductions') THEN RAISE EXCEPTION 'Extra or missing sale journal'; END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(after_row->'deductions') LOOP
  SELECT m INTO sale FROM jsonb_array_elements(after_row->'saleJournals')m WHERE m->>'id'=line->>'movement_id';
  IF sale IS NULL OR sale->>'reference_id' IS DISTINCT FROM tx::text OR sale->>'movement_type' IS DISTINCT FROM 'SALE_DEDUCT'
   OR sale->>'created_by' IS DISTINCT FROM before_row#>>'{payment,created_by}' OR(sale->>'quantity')::numeric IS DISTINCT FROM-(line->>'quantity')::numeric
   OR sale->>'stock_item_id' IS DISTINCT FROM line->>'stock_item_id' OR sale->>'unit' IS DISTINCT FROM line->>'unit' OR sale->>'location_id' IS DISTINCT FROM line->>'location_id'
   OR(sale->>'balance_after')::numeric IS DISTINCT FROM(sale->>'balance_before')::numeric+(sale->>'quantity')::numeric OR(sale->>'balance_after')::numeric<0 THEN RAISE EXCEPTION 'Sale journal arithmetic/actor mismatch'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(before_row->'audits')old WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(after_row->'audits')z WHERE z=old)) THEN RAISE EXCEPTION 'Original audit history changed'; END IF;
 FOREACH k IN ARRAY ARRAY['total_sales','total_cash','total_qr','transaction_count','void_count','refund_count'] LOOP
  IF after_row#>ARRAY['daily','0',k] IS DISTINCT FROM after_row#>ARRAY['rawMetrics',k]
   OR after_row#>ARRAY['operationalDaily','0',k] IS DISTINCT FROM after_row#>ARRAY['operationalMetrics',k] THEN RAISE EXCEPTION 'Raw/operational daily mismatch: %',k; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(after_row->'audits')z WHERE z->>'action'='FIUU_VT_LEGACY_COUNT_LOSS_ATTRIBUTED' AND z->>'user_id'=actor::text
  AND z->>'entity_id'=p_id::text AND z#>>'{new_values,attributionId}'=parent::text) THEN RAISE EXCEPTION 'Exact official attribution audit missing'; END IF;
 UPDATE pg_temp.omega___CASE_TAG___context SET after_snapshot=after_row,result=v_result||jsonb_build_object('independent_guard','PASS','exact_payment',p_id,'gross_myr',__GROSS_MYR__);
 RETURN v_result;
END;
$guard$;

CREATE TEMP TABLE IF NOT EXISTS omega___CASE_TAG___context(snapshot jsonb,after_snapshot jsonb,result jsonb) ON COMMIT PRESERVE ROWS;
TRUNCATE pg_temp.omega___CASE_TAG___context;
INSERT INTO pg_temp.omega___CASE_TAG___context(snapshot) SELECT pg_temp.omega___CASE_TAG___snapshot();
COMMIT;
BEGIN;
SET LOCAL timezone='UTC'; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s';
SELECT pg_temp.omega___CASE_TAG___post();
__FINANCIAL_TRANSACTION_END__;
__FINAL_VERIFICATION_SQL__
