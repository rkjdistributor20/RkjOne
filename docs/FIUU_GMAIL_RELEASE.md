# Fiuu VT Gmail release

The Finance tab **Semakan Fiuu VT** displays the Gmail reconciliation dashboard. Finance and Super Admin users can request a full scan, post a verified stored match and stop reconciliation. The existing Owner account uses the Super Admin role for rollout controls. Scans seek payment success evidence. Finance reconciles bank settlement in the bank records.

## Mailbox authorization on iPhone

1. Sign in to the RKJ-owned Google Cloud project with Safari, enable Gmail API and configure the OAuth consent screen. Use an Internal audience when the mailbox belongs to the RKJ Workspace and the option is available. For an External app, complete the applicable publication and verification steps before continuous operation. [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) · [Google Auth Platform](https://console.cloud.google.com/auth)
2. Create a Web application OAuth client with authorized redirect URI `https://developers.google.com/oauthplayground`. Select **Use your own OAuth credentials** in OAuth Playground. Authorize `https://www.googleapis.com/auth/gmail.readonly` as the Fiuu receiving mailbox and exchange the authorization code for tokens. [OAuth clients](https://console.cloud.google.com/auth/clients) · [OAuth Playground](https://developers.google.com/oauthplayground)
3. Enter `FIUU_GMAIL_CLIENT_ID`, `FIUU_GMAIL_CLIENT_SECRET`, `FIUU_GMAIL_REFRESH_TOKEN` and `FIUU_GMAIL_MAILBOX` directly into the production project's Edge Function Secrets. Use the refresh token obtained by the same OAuth client. [Edge Function Secrets](https://supabase.com/dashboard/project/mtygxueknokcihofdttl/functions/secrets)

## Deployment

1. Record the current Vercel production deployment and commit as the rollback target. Run the database fixture, Vitest, TypeScript, Edge type-check and a production build. Verify that open and closed shifts route through the existing Finance ledger resolver.
2. Configure `FIUU_GMAIL_ORGANIZATION_ID` and a random base64url `FIUU_GMAIL_WORKER_KEY` of at least 256 bits in Edge Function Secrets. Store the same values as `fiuu_gmail_organization_id` and `fiuu_gmail_worker_key` in Supabase Vault, alongside `fiuu_gmail_worker_url` pointing to the same project's `/functions/v1/fiuu-gmail` endpoint. Enter these values using the protected secrets interfaces. [Supabase Vault](https://supabase.com/dashboard/project/mtygxueknokcihofdttl/integrations/vault/secrets)
3. Apply `20261208150155_fiuu_vt_gmail_evidence` and `20261208150648_fiuu_vt_gmail_cron` in order and confirm both migration records. Use short lock timeouts so migration contention cannot hold up a kiosk for an extended period. Deploy the `fiuu-gmail` Edge Function and verify unauthorized requests return HTTP 401. Stage the Vercel build for the same Git commit, check the Finance route with each permitted role and a cashier, and validate POS health before promotion.
4. Enable the named job after the deployed worker and its server credentials have passed verification. In Finance HQ, use **Aktifkan imbasan automatik** so pages can be compared with the audited queue. Use **Semak Semua Sekarang** to restart from the oldest open review. Verify successive one-minute ticks, a recent Gmail token refresh, evidence counts, discrepancy reasons and updated dashboard timestamps.

   ```sql
   SELECT cron.alter_job(jobid, active := true)
   FROM cron.job WHERE jobname = 'fiuu-gmail-scan';
   ```

5. Post one eligible reviewed transaction first. Verify the payment reference, one sale, one QR payment, receipt, stock movement, Finance totals and the original shift. A closed shift retains its closure record and receives the existing QR late-posting adjustment. When the first posting and dashboard checks pass, Super Admin can use **Aktifkan auto rekonsiliasi**. Verify the job's next eligible posting and audit record. The posting stage handles up to five matches per scan and leaves conflicts in manual review.

## Rollback

1. Use **Henti Kecemasan** in Finance HQ. The database stops new Gmail scans and postings after the current atomic transaction releases its lock. If the Finance UI is unavailable, deactivate the Supabase job as shown below. If Finance must also stop manual Gmail posting while the UI is unavailable, set `automation_enabled = false`, `posting_enabled = false`, `scan_requested = false`, `emergency_stopped = true`, `run_id = NULL` and `lease_until = NULL` for that organization in `fiuu_gmail.controls` through the database management connection.

   ```sql
   SELECT cron.alter_job(jobid, active := false)
   FROM cron.job WHERE jobname = 'fiuu-gmail-scan';
   ```

2. Roll back Vercel to the recorded production deployment, then check `rkj.one`, Finance and POS availability. Preserve posted receipts, stock movements, shift adjustments and evidence. Any financial reversal must use the existing audited Finance procedure.
3. After correcting the failure, verify the replacement build and restore the cron job. Use **Tetapkan semula hentian** to clear the stop and start with scan-only operation before restoring automatic posting.
