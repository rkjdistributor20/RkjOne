-- Isolated rollback-only harness. Replace -- MONITOR_MIGRATION with the exact
-- migration after replacing public. with rkj_monitor_qa. and search_path =
-- public, pg_temp with search_path = rkj_monitor_qa, pg_temp. No provider calls.
-- Strip the migration's outer BEGIN/COMMIT so the harness remains rollback-only.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='2s';
CREATE SCHEMA rkj_monitor_qa;
CREATE TABLE rkj_monitor_qa.organizations(id uuid PRIMARY KEY);
CREATE TABLE rkj_monitor_qa.branches(id uuid PRIMARY KEY,organization_id uuid,branch_code text,status text);
CREATE TABLE rkj_monitor_qa.profiles(id uuid PRIMARY KEY,organization_id uuid,role text,status text);
CREATE TABLE rkj_monitor_qa.pos_online_payments(id uuid PRIMARY KEY,organization_id uuid,provider text,fiuu_vt_review_required boolean);
CREATE TABLE rkj_monitor_qa.notifications(organization_id uuid,recipient_id uuid,type text,title text,message text,link text,entity_type text);
INSERT INTO rkj_monitor_qa.organizations VALUES('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO rkj_monitor_qa.branches VALUES(gen_random_uuid(),'10000000-0000-4000-8000-000000000001','BR001','ACTIVE');
INSERT INTO rkj_monitor_qa.profiles VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','ADMIN','ACTIVE'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','FINANCE','ACTIVE'),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','STAFF','ACTIVE'),
 ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','SUPER_ADMIN','INACTIVE'),
 ('20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002','ADMIN','ACTIVE');
INSERT INTO rkj_monitor_qa.pos_online_payments VALUES(gen_random_uuid(),'10000000-0000-4000-8000-000000000001','fiuu_vt',true);
-- MONITOR_MIGRATION
DO $$
DECLARE
 a uuid := '10000000-0000-4000-8000-000000000001';
 admin uuid := '20000000-0000-4000-8000-000000000001';
 finance uuid := '20000000-0000-4000-8000-000000000002';
 n integer;
BEGIN
 -- Seeded roster alerts even before the first observation or valid config.
 IF rkj_monitor_qa.check_pos_fiuu_vt_recovery_monitor() THEN RAISE EXCEPTION 'Missing first run classified healthy'; END IF;
 SELECT count(*) INTO n FROM rkj_monitor_qa.notifications;
 IF n<>2 THEN RAISE EXCEPTION 'Pre-first-run stale alert missing'; END IF;
 PERFORM rkj_monitor_qa.record_pos_fiuu_vt_recovery_observation(ARRAY[]::text[],503,'{"configuration_invalid":1}');
 SELECT count(*) INTO n FROM rkj_monitor_qa.notifications;
 IF n<>8 THEN RAISE EXCEPTION 'Invalid initial config did not alert seeded tenant'; END IF;
 TRUNCATE rkj_monitor_qa.pos_fiuu_vt_recovery_alerts,rkj_monitor_qa.notifications;
 PERFORM rkj_monitor_qa.record_pos_fiuu_vt_recovery_observation(ARRAY['BR001','BR002'],200,'{"review_unavailable":1,"secret":"never persist"}');
 SELECT count(*) INTO n FROM rkj_monitor_qa.notifications;
 IF n<>6 THEN RAISE EXCEPTION 'Expected 3 issues x 2 authorized recipients, got %',n; END IF;
 IF EXISTS(SELECT 1 FROM rkj_monitor_qa.notifications WHERE organization_id<>a OR recipient_id NOT IN(admin,finance)) THEN
  RAISE EXCEPTION 'Notification tenant/role leak'; END IF;
 IF EXISTS(SELECT 1 FROM rkj_monitor_qa.pos_fiuu_vt_recovery_observation WHERE metrics ? 'secret') THEN
  RAISE EXCEPTION 'Unknown metric persisted'; END IF;
 PERFORM rkj_monitor_qa.record_pos_fiuu_vt_recovery_observation(ARRAY['BR001','BR002'],200,'{"review_unavailable":1}');
 SELECT count(*) INTO n FROM rkj_monitor_qa.notifications;
 IF n<>6 THEN RAISE EXCEPTION 'Repeated cron duplicated notifications'; END IF;
 IF NOT rkj_monitor_qa.check_pos_fiuu_vt_recovery_monitor() THEN RAISE EXCEPTION 'Fresh run classified stale'; END IF;
 UPDATE rkj_monitor_qa.pos_fiuu_vt_recovery_observation SET observed_at=clock_timestamp()-interval '181 seconds';
 IF rkj_monitor_qa.check_pos_fiuu_vt_recovery_monitor() THEN RAISE EXCEPTION 'Stale run classified healthy'; END IF;
 PERFORM rkj_monitor_qa.check_pos_fiuu_vt_recovery_monitor();
 SELECT count(*) INTO n FROM rkj_monitor_qa.notifications;
 IF n<>8 THEN RAISE EXCEPTION 'Stale alert missing or duplicated'; END IF;
 -- Recovery resolves the stale incident; a later independent failure reopens it.
 PERFORM rkj_monitor_qa.record_pos_fiuu_vt_recovery_observation(ARRAY['BR001'],503,'{}');
 SELECT count(*) INTO n FROM rkj_monitor_qa.notifications;
 IF n<>10 THEN RAISE EXCEPTION 'Failed run not independently alerted'; END IF;
 UPDATE rkj_monitor_qa.pos_fiuu_vt_recovery_observation SET observed_at=clock_timestamp()-interval '181 seconds';
 PERFORM rkj_monitor_qa.check_pos_fiuu_vt_recovery_monitor();
 SELECT count(*) INTO n FROM rkj_monitor_qa.notifications;
 IF n<>12 THEN RAISE EXCEPTION 'Resolved/reopened stale incident not alerted'; END IF;
 IF has_function_privilege('anon','rkj_monitor_qa.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)','EXECUTE')
  OR has_function_privilege('authenticated','rkj_monitor_qa.check_pos_fiuu_vt_recovery_monitor()','EXECUTE')
  OR has_table_privilege('authenticated','rkj_monitor_qa.pos_fiuu_vt_recovery_observation','SELECT') THEN
  RAISE EXCEPTION 'Least-privilege boundary failed'; END IF;
 BEGIN
  PERFORM rkj_monitor_qa.record_pos_fiuu_vt_recovery_observation(ARRAY['BR001'],200,'{"examined":-1}');
  RAISE EXCEPTION 'Negative counter accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'Invalid recovery counter' THEN RAISE; END IF;
 END;
 RAISE NOTICE 'PASS: recipient scope, dedup, sanitized metrics, fresh/stale/reopened incidents, failure alert, grants, invalid metric';
END $$;
ROLLBACK;
