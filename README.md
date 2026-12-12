# Kaotive Portal

Client portal for Kaotive: logins, client records, onboarding, approvals, files, team tasks.

**Stack:** Cloudflare Workers (Hono, server-rendered pages) + D1 (database) + R2 (files). Login is a 6-digit email code, no passwords.

## Local development

```sh
npm install
npx wrangler d1 migrations apply kaotive-portal --local
# add yourself as owner (replace the email):
npx wrangler d1 execute kaotive-portal --local --command \
  "INSERT INTO users (id,email,name,role) VALUES ('u_owner','you@example.com','Your Name','owner')"
npx wrangler dev
```

With `EMAIL_PROVIDER=log` (the default), login codes print in the terminal instead of being emailed.

## Preview deploy

Set `PREVIEW_CODES` to `"true"` and run `npx wrangler d1 execute kaotive-portal --remote --file scripts/demo-seed.sql`. Demo accounts (`team@example.com`, `client@example.com`) then see their login code on screen. Never enable this on the real portal.

## Editing onboarding questions

All questions live in `src/onboarding.ts`, grouped by section and tagged with the variants (light, standard, international) that ask them.

## Deploying (first time)

1. `npx wrangler d1 create kaotive-portal` and paste the `database_id` into `wrangler.jsonc`.
2. `npx wrangler r2 bucket create kaotive-portal-files`
3. `npx wrangler d1 migrations apply kaotive-portal --remote`
4. Set `EMAIL_PROVIDER` to `resend` and `npx wrangler secret put RESEND_API_KEY`
5. `npx wrangler deploy`, then add the custom domain `portal.kaotive.com`.

## Security notes

- Login codes and session tokens are stored only as SHA-256 hashes.
- Codes expire in 10 minutes, allow 5 attempts, and one can be requested per minute per email.
- The login page never reveals whether an email has an account.
- Session cookie is HttpOnly, Secure, SameSite=Lax; forms are CSRF-protected by Origin check.
