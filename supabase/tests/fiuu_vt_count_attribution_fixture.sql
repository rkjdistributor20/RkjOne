-- Synthetic isolated PostgreSQL fixture. No merchant credentials or real IDs.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE TYPE public.stock_unit AS ENUM('PCS','GRAM');
CREATE TYPE public.pos_shift_status AS ENUM('OPEN','CLOSED');
CREATE TYPE public.payment_method AS ENUM('CASH','QR','MIXED');
CREATE TABLE public.organizations(id uuid PRIMARY KEY);
CREATE TABLE public.branches(id uuid PRIMARY KEY,organization_id uuid,branch_code text);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,organization_id uuid,status text,role text);
CREATE TABLE public.pos_shifts(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,status pos_shift_status,closed_at timestamptz,total_cash numeric DEFAULT 0,total_qr numeric DEFAULT 0,total_sales numeric DEFAULT 0,transaction_count int DEFAULT 0,updated_at timestamptz DEFAULT now());
CREATE TABLE public.pos_online_payments(
 id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,shift_id uuid,created_by uuid,provider text,status text,
 provider_order_id text,provider_transaction_id text,gateway_ref text,provider_result jsonb,amount_rm numeric,
 created_at timestamptz,expires_at timestamptz,updated_at timestamptz DEFAULT now(),sale_payload jsonb,
 transaction_id uuid,paid_at timestamptz,failed_at timestamptz,provider_confirmed_at timestamptz,provider_confirmed_by uuid,
 fiuu_vt_review_required boolean,fiuu_vt_reconciliation_state text,fiuu_vt_review_evidence jsonb,
 fiuu_vt_review_resolution text,fiuu_vt_review_resolved_at timestamptz,fiuu_vt_review_resolved_by uuid,
 fiuu_vt_review_resolution_note text,fiuu_vt_recovery_next_at timestamptz,fiuu_vt_recovery_last_error text);
CREATE TABLE public.pos_fiuu_vt_shift_closures(shift_id uuid,organization_id uuid,branch_id uuid,review_payment_ids uuid[]);
CREATE TABLE public.pos_fiuu_vt_attempts(id uuid PRIMARY KEY,payment_id uuid,state text,op_type text,provider_order_id text,result_json jsonb,launch_lease_expires_at timestamptz,expires_at timestamptz,processing_lease_token uuid,processing_lease_expires_at timestamptz);
CREATE TABLE public.pos_trial_payment_markers(payment_id uuid PRIMARY KEY);
CREATE TABLE public.pos_trial_shift_markers(shift_id uuid PRIMARY KEY);
CREATE TABLE public.inventory_locations(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,location_type text);
CREATE TABLE public.stock_items(id uuid PRIMARY KEY,organization_id uuid,name text,category text,base_unit stock_unit);
CREATE TABLE public.products(id uuid PRIMARY KEY,organization_id uuid,name text,sku text,price numeric DEFAULT 99);
CREATE TABLE public.product_bom(id uuid PRIMARY KEY,organization_id uuid,product_id uuid,stock_item_id uuid,quantity numeric,unit stock_unit,auto_deduct boolean,created_at timestamptz,updated_at timestamptz);
CREATE TABLE public.inventory_balances(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,location_id uuid,stock_item_id uuid,quantity numeric,unit stock_unit,last_movement_at timestamptz,updated_at timestamptz DEFAULT now(),UNIQUE(location_id,stock_item_id));
CREATE TABLE public.stock_movements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,movement_type text,location_id uuid,stock_item_id uuid,quantity numeric,unit stock_unit,balance_before numeric,balance_after numeric,reference_type text,reference_id uuid,notes text,created_by uuid,created_at timestamptz DEFAULT now(),production_date date);
CREATE TABLE public.stock_batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,location_id uuid,stock_item_id uuid,quantity_remaining numeric,unit stock_unit,production_date date,expires_on date,inbound_movement_id uuid,status text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE TABLE public.stock_counts(id uuid PRIMARY KEY,organization_id uuid,location_id uuid,status text,captured_at timestamptz,created_at timestamptz,counted_by uuid,approved_by uuid,capture_id uuid,staff_observation boolean);
CREATE TABLE public.stock_count_items(id uuid PRIMARY KEY,count_id uuid,stock_item_id uuid,system_quantity numeric,counted_quantity numeric,variance numeric GENERATED ALWAYS AS(counted_quantity-system_quantity) STORED,unit stock_unit);
CREATE TABLE public.pos_stock_count_captures(id uuid PRIMARY KEY,location_id uuid,captured_by uuid,shift_id uuid,captured_at timestamptz,items jsonb);
CREATE TABLE public.pos_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,shift_id uuid,transaction_number text,status text,subtotal numeric,discount numeric,total numeric,payment_method text,cash_amount numeric,qr_amount numeric,change_amount numeric,created_by uuid,created_at timestamptz DEFAULT now(),offline_id text,receipt_email text,receipt_phone text,synced_at timestamptz);
CREATE TABLE public.pos_transaction_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),transaction_id uuid,product_id uuid,product_name text,sku text,quantity int,unit_price numeric,line_total numeric);
CREATE TABLE public.pos_stock_deductions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),transaction_id uuid,transaction_item_id uuid,stock_item_id uuid,quantity numeric,unit stock_unit,location_id uuid,movement_id uuid);
CREATE TABLE public.pos_payments(transaction_id uuid,payment_method text,amount numeric);
CREATE TABLE public.pos_receipts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),transaction_id uuid,receipt_number text,receipt_data jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE public.pos_daily_summaries(organization_id uuid,branch_id uuid,summary_date date,total_sales numeric,total_cash numeric,total_qr numeric,transaction_count int,PRIMARY KEY(organization_id,branch_id,summary_date));
CREATE FUNCTION public.is_roti_stock_item(p_id uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT category='Roti' FROM public.stock_items WHERE id=p_id $$;
CREATE FUNCTION public.roti_shelf_life_days() RETURNS int LANGUAGE sql AS $$ SELECT 3 $$;
CREATE FUNCTION public.refresh_pos_daily_summary(p_org uuid,p_branch uuid,p_day date) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.pos_daily_summaries SELECT p_org,p_branch,p_day,coalesce(sum(total),0),coalesce(sum(cash_amount),0),coalesce(sum(qr_amount),0),count(*)::int
 FROM public.pos_transactions WHERE organization_id=p_org AND branch_id=p_branch AND created_at::date=p_day AND status='COMPLETED'
 ON CONFLICT(organization_id,branch_id,summary_date) DO UPDATE SET total_sales=excluded.total_sales,total_cash=excluded.total_cash,total_qr=excluded.total_qr,transaction_count=excluded.transaction_count
$$;
