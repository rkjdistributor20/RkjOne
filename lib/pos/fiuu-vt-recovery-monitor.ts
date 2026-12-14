import { createAdminClient } from '../supabase/admin';
import { getFiuuVtBranches } from './fiuu-vt-server';
import type { FiuuVtRecoveryRun } from './fiuu-vt-recovery-worker';

type MonitorClient = Pick<ReturnType<typeof createAdminClient>, 'rpc'>;

function count(value: unknown): number {
 return typeof value === 'number' && Number.isFinite(value)
  ? Math.min(1_000_000, Math.max(0, Math.trunc(value))) : 0;
}

/** Operational evidence only: never changes payment, shift, stock or lane state. */
export async function recordFiuuVtRecoveryObservation(
 run: FiuuVtRecoveryRun,
 durationMs: number,
 service?: MonitorClient,
): Promise<boolean> {
 try {
  let branches: string[] = [];
  let configurationInvalid = 0;
  try { branches = [...getFiuuVtBranches()].sort(); } catch { configurationInvalid = 1; }
  const body = run.body;
  const { data, error } = await (service ?? createAdminClient()).rpc(
   'record_pos_fiuu_vt_recovery_observation',
   {
    p_branch_codes: branches,
    p_run_status: run.status,
    p_metrics: {
     duration_ms: count(durationMs),
     examined: count(body.examined),
     received_examined: count(body.receivedAttemptsExamined),
     released_examined: count(body.releasedExamined),
     rotated: count(body.rotated),
     quarantined: count(body.quarantined),
     skipped_branches: count(body.skippedBranches?.length),
     review_unavailable: body.automaticReview && 'error' in body.automaticReview ? 1 : 0,
     configuration_invalid: configurationInvalid,
     stalled_examined: count(body.stalledPending?.examined),
     stalled_attention: count(body.stalledPending?.attention),
     stalled_deferred: count(body.stalledPending?.deferred),
     stalled_truncated_branches: count(body.stalledPending?.truncatedBranches),
    },
   },
  );
  return !error && data === true;
 } catch {
  return false;
 }
}

export async function checkFiuuVtRecoveryMonitor(service?: MonitorClient): Promise<boolean | null> {
 try {
  const { data, error } = await (service ?? createAdminClient()).rpc('check_pos_fiuu_vt_recovery_monitor');
  return !error && typeof data === 'boolean' ? data : null;
 } catch {
  return null;
 }
}
