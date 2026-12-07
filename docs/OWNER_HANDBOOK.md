# MediFlow AI: Owner Handbook

Written for the platform owner (the super admin). It lists every secret and switch to remember, what to turn on,
and what to focus on. **This file contains no real secrets.** Never write real values into the repo, a chat, or a
screenshot; keep them in a password manager (Bitwarden, 1Password) and in your host's environment-variable screen.

---

## 1. Focus list (do these in this order)

| # | Do this | Why it matters | Where |
| --- | --- | --- | --- |
| 1 | Turn on **MFA** for your super admin account (authenticator app), then a **passkey / hardware key** | A stolen password alone becomes useless. Biggest single protection | Firebase Console > Authentication > Sign-in method > Multi-factor |
| 2 | Set **`SUPER_ADMIN_ALLOWED_IPS`** to your own IP(s) | Strangers are blocked even if they find the page, and you are alerted | Host env vars |
| 3 | Set **`SUPER_ADMIN_LOGIN_PATH`** to a long random path | Owner login stops existing at the public address | Host env vars |
| 4 | Add **`RESEND_API_KEY`** + **`SECURITY_ALERT_EMAIL`** | You hear about attacks in minutes | Host env vars (see docs/SECURITY_ALERTS.md) |
| 5 | Run **migration 009** (and 007/008 if not done) after a **backup** | Anti-tamper audit log, locked-down database | Supabase SQL editor |
| 6 | Confirm **`ENABLE_DEMO_ENVIRONMENT`** is `false` and `VITE_ENABLE_DEMO_MODE` is off in production | Demo accounts must not exist on the real system | Host env vars |
| 7 | Enable **Firebase App Check** (reCAPTCHA Enterprise), then `APP_CHECK_ENFORCE=true` | Blocks scripts and fake clients from calling your API | Firebase Console + env |
| 8 | Add **Upstash Redis** keys for shared rate limits (needed once you run more than one server) | Attackers cannot dodge limits by hitting different servers | Env vars |
| 9 | Turn on **backups** (Supabase Point-in-Time Recovery or daily backups) and test one restore | A hack or a mistake must not end the business | Supabase |
| 10 | Get a **legal and security review** before real patient data (India's DPDP Act, hospital contracts) | Code cannot make you compliant by itself | Lawyer / auditor |

If you only have an hour, do 1, 2, 3, 4.

---

## 2. Secrets: what each one is and how to treat it

**Rule of thumb:** anything starting with `VITE_` is shipped to every visitor's browser and is *public by design*
(Firebase web config, Supabase publishable key). Everything else is **secret and server-only**.

| Variable | Secret? | What it does | If it leaks |
| --- | --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | **YES, most dangerous** | Full database access, bypasses row-level security | Rotate in Supabase immediately; review audit logs |
| `SUPABASE_JWT_SECRET` | **YES** | Signs Supabase tokens | Rotate; all sessions invalidated |
| Firebase service account JSON (`GOOGLE_APPLICATION_CREDENTIALS` or equivalent) | **YES** | Server can verify and revoke any user | Delete the key in Google Cloud > IAM > Service accounts, create a new one |
| `DOCUMENT_SIGNING_SECRET` | **YES** | Signs short-lived download links for medical documents | Rotate; old links stop working (fine) |
| `GEMINI_API_KEY` | **YES** | AI assistant spend | Revoke in Google AI Studio, restrict key |
| `RESEND_API_KEY` | **YES** | Sends alert email as you | Revoke in Resend |
| `SECURITY_ALERT_WEBHOOK_URL` | **YES** (a topic URL is a password) | Phone push or Slack alerts | Change the topic or webhook |
| `SUPER_ADMIN_LOGIN_PATH` | **YES** | Your secret entrance | Pick a new path and redeploy |
| `PLATFORM_SUPER_ADMIN_EMAIL` | Semi-private | The only account that can be super admin | Not a password, but keep it quiet |
| `SUPER_ADMIN_ALLOWED_IPS` | Private | Who may reach super admin routes | Update when your IP changes |
| `TEST_DATABASE_URL` | **YES** if it points at a real DB | Tests only; never point at production | Use a throwaway DB only |
| `VITE_FIREBASE_*`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_FIREBASE_APP_CHECK_SITE_KEY` | No (public) | Browser client config | Safe, but restrict the Firebase API key by domain in Google Cloud |

Where to keep them:
- **Password manager**: one secure note per secret, plus your super admin password, recovery codes and MFA backup codes.
- **Hosting dashboard**: the environment-variable screen only. Never commit `.env` (it is git-ignored; `.env.example` has no real values).
- **Offline copy**: print or write MFA recovery codes and keep them somewhere physical and safe. If you lose your authenticator
  and recovery codes you can be locked out of your own platform.

Rotation habit: rotate the service role key, signing secret and API keys **every 6 months and whenever a person with
access leaves**. After rotating, redeploy.

---

## 3. Your secret entrance (super admin login)

1. Generate a random value: 16+ characters of letters/digits, e.g. `ops-` plus a random string from your password manager.
2. Set `SUPER_ADMIN_LOGIN_PATH=/ops-<random>/login` in the host and redeploy.
3. Bookmark `https://your-domain/ops-<random>/login` on your own devices only. Do not share it or type it in chat.
4. Check: `https://your-domain/super-admin/login` should now show the normal landing page.
5. Still protected by MFA, the IP allow-list, and server-side role checks. The path is only a first layer: a leaked
   browser history or screenshot reveals it, so rely on layers 1 and 2 above.
6. If the path is ever exposed, change the variable and redeploy; the old path stops working at once.

---

## 3b. Typed secret phrase (no link anywhere)

1. Set `SUPER_ADMIN_KNOCK_PHRASE` (12+ characters, a long passphrase) in the host. Optionally set `OWNER_COOKIE_SECRET` (random 32+ chars). Redeploy.
2. Open the public landing page, do not click in any input, type the phrase and press Enter. Nothing appears on screen while you type.
3. If correct, a 10-minute unlock cookie is set and the super admin login opens. `/control-center` redirects to `/` without that cookie.
4. A wrong phrase returns an identical 404. Limit: 5 attempts per 15 minutes per IP. Every attempt is audited; a correct one alerts you.
5. MFA, hardware key and the IP allow-list still apply after the phrase. Change the phrase if anyone could have seen you type it.

## 3c. Patient access to a hospital

1. Patient signs up, then picks hospital and branch. A PENDING request is created, never auto-approved.
2. Receptionist (own branch) or hospital admin opens "Patient Requests", ticks "identity verified" and approves, or rejects with a reason.
3. Only after approval does the patient portal open. Suspend/revoke stays with the hospital admin.

---

## 4. What you will be told, and what to do

| Alert | Meaning | Do |
| --- | --- | --- |
| Super admin session from new IP | You (or someone) signed in from a new place | If not you: Sign out everywhere, change password, re-enrol MFA |
| Non-owner tried super admin routes / promotion blocked | Someone is probing | Check Security activity; keep the IP allow-list on |
| 5 failed logins in 10 minutes | Password guessing | Usually blocked already; watch for a repeat |
| Audit log tampering detected | Rows edited or deleted | Treat as a breach: rotate all secrets, restore from backup, review Supabase access |

Daily habit (2 minutes): open Super Admin > Audit Logs > **Security activity**. Weekly: press verify on the audit log.

---

## 5. If you think you were hacked: first 30 minutes

1. Super Admin > Security activity > **Sign out everywhere** (if you can still get in).
2. Firebase Console > Authentication: disable the suspicious account(s).
3. Rotate: Supabase service role key + JWT secret, Firebase service account key, `DOCUMENT_SIGNING_SECRET`, API keys. Redeploy.
4. Change your Google, GitHub, Supabase, Firebase, hosting and email passwords; make sure each has MFA.
5. Read the audit log for what was changed (admin assignments, hospital changes, document access).
6. If patient data may have been exposed, get legal advice on breach-notification duties (DPDP Act) before announcing.

---

## 6. Accounts that can ruin you (protect them like the super admin)

These are not in the app, but whoever controls them controls the app. Put MFA on every one:
- Your **Google account** (Firebase and Gmail), ideally with Advanced Protection
- **GitHub** (can change code and secrets): MFA, protect `main`, require pull requests
- **Supabase** and **hosting** dashboards
- **Domain registrar and DNS** (someone who controls DNS can impersonate your site)
- The **email** that receives alerts and password resets

---

## 7. Honest limits

- No system is unhackable. This reduces the odds and gives you early warning.
- Obscurity (secret path) is a bonus, not a lock. MFA, the IP allow-list and tested backups are the locks.
- Live Supabase and Firebase settings could not be verified from the code. Check them in the consoles.
- No penetration test or legal review has been done. Do both before storing real patient records.
