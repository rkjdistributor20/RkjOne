# Fiuu VT Gmail release

The Finance tab **Semakan Fiuu VT** displays the Gmail reconciliation dashboard. This release is scan-only: Finance and Super Admin users can request a scan and stop it, but cannot post Gmail matches. The existing Owner account uses the Super Admin role for scan controls. Scans seek payment success evidence. Finance reconciles bank settlement in the bank records.

Read the [staging audit, synthetic retention checks and rollback gates](FIUU_GMAIL_STAGING_AUDIT_AND_ROLLBACK.md) before using these deployment steps. The audit is not authorization to deploy or apply migrations.

## Mailbox authorization on iPhone

1. Sign in to the RKJ-owned Google Cloud project with Safari, enable Gmail API and configure the OAuth consent screen. Use an Internal audience when the mailbox belongs to the RKJ Workspace and the option is available. For an External app, complete the applicable publication and verification steps before continuous operation. [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) · [Google Auth Platform](https://console.cloud.google.com/auth)
2. Create a Web application OAuth client with authorized redirect URI `https://developers.google.com/oauthplayground`. Select **Use your own OAuth credentials** in OAuth Playground. Authorize `https://www.googleapis.com/auth/gmail.readonly` as the Fiuu receiving mailbox and exchange the authorization code for tokens. [OAuth clients](https://console.cloud.google.com/auth/clients) · [OAuth Playground](https://developers.google.com/oauthplayground)
3. Enter `FIUU_GMAIL_CLIENT_ID`, `FIUU_GMAIL_CLIENT_SECRET`, `FIUU_GMAIL_REFRESH_TOKEN` and `FIUU_GMAIL_MAILBOX` directly into the production project's Edge Function Secrets. Use the refresh token obtained by the same OAuth client. [Edge Function Secrets](https://supabase.com/dashboard/project/mtygxueknokcihofdttl/functions/secrets)

## Deployment

1. Record the current Vercel production deployment and commit as the rollback target. Run `node supabase/tests/fiuu_vt_gmail_local.mjs --archive-restore` with PGlite available, `npm test`, TypeScript, Edge type-check and a production build. The disposable fixture must show that evidence can be matched without writing to the POS ledger, including for open and closed shifts. The local archive restore is not a substitute for a provider restore from a synthetic-only source.
2. Configure `FIUU_GMAIL_ORGANIZATION_ID` and a random base64url `FIUU_GMAIL_WORKER_KEY` of at least 256 bits in Edge Function Secrets. Store the same values as `fiuu_gmail_organization_id` and `fiuu_gmail_worker_key` in Supabase Vault, alongside `fiuu_gmail_worker_url` pointing to the same project's `/functions/v1/fiuu-gmail` endpoint. Enter these values using the protected secrets interfaces. [Supabase Vault](https://supabase.com/dashboard/project/mtygxueknokcihofdttl/integrations/vault/secrets)
3. Apply only `20261208150155_fiuu_vt_gmail_evidence`, `20261208150648_fiuu_vt_gmail_cron` and `20261211150000_fiuu_gmail_scan_only` in order and confirm their migration records. Do not start the job before the scan-only migration is in place. Deploy the `fiuu-gmail` Edge Function and verify unauthorized requests return HTTP 401. Stage the Vercel build for the same Git commit. Check the Finance route with the permitted roles and a cashier, verify both posting actions are rejected using synthetic data, and validate POS health before promotion.
4. Enable the named job after the deployed worker and its server credentials have passed verification. In Finance HQ, use **Aktifkan imbasan automatik** so pages can be compared with the audited queue. Use **Semak Semua Sekarang** to restart from the oldest open review. Verify successive one-minute ticks, a recent Gmail token refresh, evidence counts, discrepancy reasons and updated dashboard timestamps.

   ```sql
   SELECT cron.alter_job(jobid, active := true)
   FROM cron.job WHERE jobname = 'fiuu-gmail-scan';
   ```

5. Confirm `posting_enabled = false`, successful scan runs, and no Gmail reconciliation posting audit entries from the rollout. Do not post manually or automatically, or create a test payment. Any later posting release requires separate authorization and implementation.

## Rollback

1. Use **Henti Kecemasan** in Finance HQ. The database stops new Gmail scans and postings after the current atomic transaction releases its lock. If the Finance UI is unavailable, deactivate the Supabase job as shown below. If Finance must also stop manual Gmail posting while the UI is unavailable, set `automation_enabled = false`, `posting_enabled = false`, `scan_requested = false`, `emergency_stopped = true`, `run_id = NULL` and `lease_until = NULL` for that organization in `fiuu_gmail.controls` through the database management connection.

   ```sql
   SELECT cron.alter_job(jobid, active := false)
   FROM cron.job WHERE jobname = 'fiuu-gmail-scan';
   ```

2. Roll back Vercel to the recorded production deployment, then check `rkj.one`, Finance and POS availability. Preserve posted receipts, stock movements, shift adjustments and evidence. Any financial reversal must use the existing audited Finance procedure.
3. After correcting the failure, verify the replacement build and restore the cron job. Use **Tetapkan semula hentian** to clear the stop and resume scan-only operation.
