# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in this project, please report it by
opening a
[GitHub Security Advisory](https://github.com/Audiobookphile/audiobookphile-backend/security/advisories/new)
or by emailing the maintainer directly. All reports will be reviewed promptly.

Please include the following in your report:

- Type of issue (e.g., XSS, SQL injection, authentication bypass, insecure
  direct object reference)
- The affected file, component, or endpoint
- Step-by-step instructions to reproduce the issue
- Potential impact of the vulnerability

## Scope

This repository covers the Audiobookphile Supabase backend, including PostgreSQL
database schemas, migrations, Row Level Security (RLS) policies, and Deno Edge
Functions.

### Key Security Boundaries

- Row Level Security (RLS) is strictly enforced at the database engine level on
  every public table. All client access is bounded by user ownership or tenant
  isolation.
- Supabase Vault (`vault.secrets`) encrypts production credentials and Sentry
  DSNs at rest, accessible only through the security-definer function
  `public.read_secret()` restricted to `service_role`.
- Edge Functions authenticate incoming requests with Supabase JWT bearer tokens
  and validate role-based scopes (`user_type` = `root`, `admin`, `user`).
- Storage audio files and private attachments use time-limited presigned S3/B2
  URLs generated on demand.

### Secret Handling

- **No secrets in git.** `.env`, `env/*.env` and credential files are never
  committed; `scripts/security-audit.sh` fails the build if one is staged, or
  if source uses an insecure random generator.
- **Supabase Vault** holds long-lived credentials (`SENTRY_DSN` and friends).
  They are read at runtime through the security-definer function
  `public.read_secret()`, granted to `service_role` only.
- **Edge Function secrets** (Backblaze B2 key pairs per tier, TOTP/2FA signing
  keys, Stripe keys, `SERVICE_ROLE_KEY`) are set with `supabase secrets set` and
  reachable only from the Edge runtime — never from the browser.
- **`SUPABASE_SERVICE_ROLE_KEY` is server-only.** It is never shipped to the
  web client and never returned by an API response; endpoints that need it
  construct their own client inside the Edge Function.
- **RLS policies decide row access.** Security-definer helpers that back a
  policy (`public.is_admin`, storage quota aggregates) are granted to the
  minimum role that needs them, never to `anon`.
- **Rotation.** ASC API keys, Stripe keys and B2 keys are read from environment
  variables by `scripts/asc-credentials.sh` and the deploy workflows, so
  rotating one is a single edit in GitHub/Supabase secrets.

## Vulnerability Disclosure & Triage

1. **Acknowledge** the report within 3 working days (through the GitHub
   Security Advisory thread, or the maintainer's email).
2. **Triage** by severity of impact on real data: account takeover, privilege
   escalation or data exposure at the database level first; client-only issues
   (UI/DoS on one session) after.
3. **Fix privately.** Work on a branch off `main`; never push the report details
   to a public discussion while the issue is still exploitable.
4. **Deploy & verify.** Production deploys go through the GitHub Actions
   workflow (`Deploy Supabase Backend (Migrations & Edge API)`); the fix is
   confirmed against production before the advisory is published.
5. **Credit.** Researchers are credited in the advisory unless they ask not to
   be.

## Supported Versions

Security updates are provided for the latest release on the `main` branch.

## Acknowledgements

We appreciate the work of security researchers who help keep this project and
its users safe.
