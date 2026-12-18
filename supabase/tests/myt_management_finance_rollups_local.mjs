// Disposable PostgreSQL only. Reuses the original operational report fixtures.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.RKJ_TEST_PGLITE_MODULE || '@electric-sql/pglite');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const fixture = read('./operational_report_workspace_local.sql').split('SET LOCAL ROLE authenticated;')[0]
  .replace(/^\\ir (.*)$/gm, (_, path) => read(path.trim()));
const table = read('../migrations/00006_shifts_payroll_finance.sql').match(/CREATE TABLE daily_financial_reports \([\s\S]*?^\);/m)[0];
const oldView = read('../migrations/00010_functions_triggers.sql').split('CREATE OR REPLACE VIEW dashboard_stats AS')[1];
const oldFinance = read('../migrations/00017_finance_rpc.sql')
  .split('CREATE OR REPLACE FUNCTION generate_daily_financial_report(')[1]
  .split('GRANT EXECUTE ON FUNCTION create_finance_collection')[0];
const oldSnapshot = read('../migrations/20260710151434_dashboard_performance_acceleration.sql')
 .split('CREATE OR REPLACE FUNCTION public.get_dashboard_snapshot(')[1];
const db = new PGlite();
try {
  await db.exec(fixture + `
    ALTER TABLE public.organizations ADD COLUMN status text DEFAULT 'ACTIVE';
    ALTER TABLE public.finance_collections ADD COLUMN amount numeric DEFAULT 1, ADD COLUMN status text DEFAULT 'PENDING';
    ALTER TABLE public.stock_items ADD COLUMN critical_threshold numeric, ADD COLUMN min_threshold numeric;
    CREATE TABLE public.inventory_balances(organization_id uuid, stock_item_id uuid, quantity numeric);
    CREATE TABLE public.approval_requests(organization_id uuid, branch_id uuid, status text);
    ${table}
    GRANT SELECT ON public.approval_requests, public.inventory_balances, public.daily_financial_reports TO authenticated;
    INSERT INTO public.daily_financial_reports(organization_id,report_date,total_banked,report_data)
      VALUES(test_id(1),'2026-11-27',999,'{"basis":"legacy"}');
    COMMIT;
  `);
  await db.exec('CREATE OR REPLACE FUNCTION public.get_dashboard_snapshot(' + oldSnapshot);
  await db.exec('CREATE OR REPLACE VIEW dashboard_stats AS' + oldView.trimEnd().split(';')[0] + ';');
  await db.exec('CREATE OR REPLACE FUNCTION generate_daily_financial_report(' + oldFinance);
  await db.exec('GRANT SELECT ON public.dashboard_stats TO authenticated;');
  await db.exec(read('../migrations/20261130122500_myt_management_finance_rollups.sql'));
  await db.exec(`
    SET ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub',test_id(21)::text,false);
    CREATE TEMP TABLE rollups_before AS
      SELECT * FROM read_myt_pos_rollups(test_id(1),NULL,'2026-11-27','2026-11-28');
    RESET ROLE;
  `);
  await db.exec('BEGIN;\n' + read('../migrations/20261218153949_optimize_myt_dashboard_rollups.sql') + '\nCOMMIT;');
  await db.exec(`
    SET TIME ZONE 'America/Los_Angeles';
    SET ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub',test_id(21)::text,false);
    WITH actual AS (
      SELECT * FROM read_myt_pos_rollups(test_id(1),NULL,'2026-11-27','2026-11-28')
    )
    SELECT check_report(NOT EXISTS ((TABLE rollups_before EXCEPT ALL TABLE actual)
      UNION ALL (TABLE actual EXCEPT ALL TABLE rollups_before)), 'optimized rollups match the previous ledger totals');
    SELECT check_report(NOT EXISTS (
      SELECT 1 FROM read_myt_pos_rollups(test_id(1),NULL,'2026-11-27','500000-12-31')
    ), 'out-of-range dates return no rows');
    SELECT check_report(NOT EXISTS (
      SELECT 1 FROM read_myt_pos_rollups(test_id(1),ARRAY[test_id(13)],'2026-11-27','2026-11-28')
    ), 'MYT RPC may not include an unassigned same-region branch');
    SELECT check_report(NOT EXISTS (
      SELECT 1 FROM read_myt_pos_rollups(test_id(2),NULL,'2026-11-27','2026-11-28')
    ), 'MYT RPC may not accept another tenant, including malformed grants');
    WITH expected AS (
      SELECT branch_id, (sold_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS summary_date,
        sum(recorded_sales) AS total_sales,sum(cash) AS total_cash,sum(qr) AS total_qr,
        sum(sales_count)::bigint AS transaction_count,count(*) FILTER (WHERE status='VOIDED') AS void_count,
        count(*) FILTER (WHERE status='REFUNDED') AS refund_count
      FROM report_internal.operational_sales(ARRAY[test_id(11),test_id(12)],
        '2026-11-27 00:00+08','2026-11-29 00:00+08',NULL,NULL,NULL,false)
      GROUP BY 1,2
    ), actual AS (
      SELECT * FROM read_myt_pos_rollups(test_id(1),NULL,'2026-11-27','2026-11-28')
    )
    SELECT check_report(NOT EXISTS ((TABLE expected EXCEPT TABLE actual) UNION (TABLE actual EXCEPT TABLE expected)),
      'totals match the established operational report, including late QR and trial exclusion');
    SELECT check_report((SELECT total_qr=7 FROM read_myt_pos_rollups(test_id(1),ARRAY[test_id(11)],'2026-11-27','2026-11-27')),
      'late and repeated proof included once on original MYT day');
    SELECT check_report((SELECT total_qr=0 FROM read_myt_pos_rollups(test_id(1),ARRAY[test_id(12)],'2026-11-27','2026-11-27')),
      'mismatched proof not counted as confirmed QR');
    SELECT check_report((SELECT total_qr=6 FROM read_myt_pos_rollups(test_id(1),ARRAY[test_id(11)],'2026-11-28','2026-11-28')),
      'midnight following day remains separate and pending manual QR excluded');
    SELECT check_report((SELECT sales_this_month=(SELECT sales_this_month FROM get_dashboard_snapshot(test_id(1),NULL))
      FROM dashboard_stats WHERE organization_id=test_id(1)), 'HQ view and AM snapshot share the same clock');
    DO $$BEGIN
      PERFORM generate_daily_financial_report(DATE '2026-11-27',test_id(11));
      RAISE EXCEPTION 'AM unexpectedly generated a Finance report';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END$$;
    SELECT set_config('request.jwt.claim.sub',test_id(30)::text,false);
    SELECT check_report((generate_daily_financial_report(DATE '2026-11-27',test_id(11))->>'total_banked')::numeric=50,
      'branch deposit day and trial/pending/foreign exclusions');
    SELECT check_report((generate_daily_financial_report(DATE '2026-11-28',test_id(11))->>'total_banked')::numeric=80,
      'just-after-midnight deposit assigned to MYT day');
    SELECT generate_daily_financial_report(DATE '2026-11-27',NULL);
    SELECT generate_daily_financial_report(DATE '2026-11-27',NULL);
    RESET ROLE;
    SELECT check_report((SELECT count(*)=1 FROM daily_financial_reports WHERE branch_id IS NULL
      AND report_date='2026-11-27' AND report_data->>'basis'='MYT_LEDGER_V1'), 'org report replay is idempotent');
    SELECT check_report((SELECT count(*)=1 FROM daily_financial_reports WHERE total_banked=999
      AND report_data->>'basis'='legacy'), 'prior report retained');
  `);
  const { rows } = await db.query('SELECT COUNT(*)::int n FROM pos_transactions');
  assert.equal(rows[0].n, 17);
  console.log('MYT rollup fixture passed: scopes, midnight, late QR, deposits, historical report, and unchanged POS ledger.');
} catch (error) {
  console.error(error.message, error.code, error.detail);
  process.exitCode = 1;
} finally {
  await db.close();
}
