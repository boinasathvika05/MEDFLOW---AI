# Owner security alerts and monitoring

What you get once this is configured:

| You get | When |
| --- | --- |
| Email (and optional phone push) | Super admin session starts from a new IP, or the first use in 12 hours |
| Email, CRITICAL | A non-owner touches super admin routes, a super admin promotion is attempted, the IP allow-list blocks a request, or MFA or a hardware key is missing |
| Email, HIGH | 5 failed logins from one IP in 10 minutes |
| Email, CRITICAL | The audit-log hash chain fails verification (rows edited or deleted). Checked daily and whenever you press verify |
| Console panel | Super Admin > Audit Logs > Security activity (recent sign-ins, blocked attempts, admin changes, Sign out everywhere) |

Alerts are de-duplicated (one per 10 minutes per event) and never block a request. They contain the account, IP,
device and time, and never tokens, passwords or medical data.

## 1. Turn on email alerts (5 minutes)

1. Create a free account at https://resend.com using your Gmail address and create an API key.
2. In your hosting environment variables set:
   - `RESEND_API_KEY` = the key
   - `SECURITY_ALERT_EMAIL` = the address that should receive alerts (set it only in the host's environment variables, never in the repo)
   - `SECURITY_ALERT_FROM` = leave the default for testing. For real use, verify your own domain in Resend and use
     `MediFlow Security <alerts@yourdomain>`.
3. Restart the server. Trigger a test: sign in as super admin from a new browser; you should get an email within seconds.

## 2. Optional phone push

Install the ntfy app, subscribe to a long random topic (for example `mediflow-ab12cd34ef56`), then set
`SECURITY_ALERT_WEBHOOK_URL=https://ntfy.sh/mediflow-ab12cd34ef56`. Slack and Discord webhook URLs also work.
Treat the topic name as a secret.

## 3. Lock the super admin entrance (the most effective step)

1. **MFA** (already enforced by the server): in Firebase Console > Authentication > Sign-in method > Multi-factor
   authentication, enable TOTP, then enrol your authenticator app on the super admin account.
2. **Hardware key / passkey** (optional, strongest): set `SUPER_ADMIN_REQUIRE_HARDWARE_KEY=true` after enrolling one.
3. **IP allow-list**: set `SUPER_ADMIN_ALLOWED_IPS` to your own IP(s) or CIDR range, for example
   `203.0.113.9,198.51.100.0/24`. Anyone else is blocked and you are alerted. If your home IP changes, update the
   variable (or use a VPN with a fixed IP). Keep a second trusted IP so you cannot lock yourself out.
4. **Strong, unique password** in a password manager. Turn on Google's Advanced Protection for the Google account
   if you sign in with Google.
5. Keep `PLATFORM_SUPER_ADMIN_EMAIL` set to your address; no other account can become super admin.

## 4. Daily integrity check

The server verifies the audit hash chain 2 minutes after start and then every 24 hours. It requires migration 009
to be applied in Supabase (run `supabase/migrations/009_mediflow_audit_hash_chain_and_indexes.sql` after a backup).
This timer lives inside the server process, so if you run several instances each will check once a day, which is
harmless. On platforms that sleep idle servers (some free tiers), use an external uptime/cron service to call
`GET /api/health` regularly so the server stays awake, or press "verify" in the console.

## If you ever get an alert you do not recognise

1. Super Admin > Audit Logs > Security activity > **Sign out everywhere**.
2. Change your password and re-enrol MFA.
3. In Firebase Console, disable the account if needed, then review Security activity and the audit logs for what
   the attacker touched (admin assignments, hospital changes).
4. Rotate secrets: Supabase service role key, Firebase service account, `RESEND_API_KEY`.

## Limits (honest)

- Alert delivery depends on Resend or your webhook being up. Configure both for redundancy.
- The "new IP" memory lives in server memory, so after a restart you may get one extra alert. That is deliberate.
- These alerts detect and slow an attacker; they do not replace MFA and the IP allow-list, which prevent access.
