# Kaotive Portal

One app with two faces: **Kaotive Studio** (studio.kaotive.com) for the team and **Kaotive Portal** (portal.kaotive.com) for clients. Logins, client records, onboarding, projects, deliverables, file uploads, internal and client review, approvals and delivery.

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

## Tests

`npm test` starts the app with an empty temporary database and walks a fake client through the whole flow, including the permission checks for every role. `npm run typecheck` checks types.

## Dashboard and tasks

The studio home shows deliverables and tasks together: your own work by due date, what needs checking or sending, what nobody has taken, and who has what. A task is an optional step inside a deliverable, or a studio job with no client. Clients never see tasks.

## How work moves

Client > project (or retainer cycle) > deliverable > versions. A deliverable goes To do, In progress, Internal review, Client review, Approved, Delivered.

- A version is locked once submitted. Any change means a new version, which needs a fresh approval.
- Every stage change goes through `move()` in `src/data.ts`. It only applies if the deliverable is still on the version the person was looking at, so a stale page can't approve the wrong thing.
- Permission rules are all in `src/access.ts`. `clientBundle()` in `src/data.ts` removes everything internal before a client page is built.
- File storage is only touched in `src/storage.ts`, so files can move to another provider later.

| Role | Can do |
| --- | --- |
| Owner | Everything, including the team page |
| Team | All studio work, including clearing internal review and sending to clients |
| Reviewer | See work and its tasks, leave internal notes |
| Freelancer | Only their assigned work: upload, submit for internal review. With just a task on it: open the work, add working files, mark the task done |
| Client | Only their own published work: comment, approve, request changes, download released files |

## Preview deploy

`npm run deploy:preview`, then `npx wrangler d1 execute kaotive-portal --remote --file scripts/demo-seed.sql`. Demo accounts (`team@`, `partner@`, `reviewer@`, `freelancer@` and `client@example.com`) see their login code on screen, so anyone with the address can get in. Uploads there are capped at 50 MB a file and 1 GB in total. Never set `PREVIEW_CODES` on the real portal.

## Editing onboarding questions

All questions live in `src/onboarding.ts`, grouped by section and tagged with the variants (light, standard, international) that ask them.

## Deploying (first time)

1. Turn on R2 in the Cloudflare dashboard, then `npx wrangler r2 bucket create kaotive-portal-files`
2. `npx wrangler d1 migrations apply kaotive-portal --remote`. Migration 0003 logs everyone out once.
3. Set `EMAIL_PROVIDER` to `resend` and `npx wrangler secret put RESEND_API_KEY`
4. Move kaotive.com's DNS to Cloudflare (copy the Framer and email records first), then uncomment `routes` in `wrangler.jsonc`.
5. `npx wrangler deploy`

## Security notes

- Login codes and session tokens are stored only as SHA-256 hashes.
- Codes expire in 10 minutes, allow 5 attempts, and one can be requested per minute per email.
- The login page never reveals whether an email has an account.
- Session cookie is HttpOnly, Secure, SameSite=Lax; forms are CSRF-protected by Origin check.
- Files are private. Every request for one is checked against the person's role, or against the secure link it came from.
- Secure links are stored as hashes, tied to one person and one version, expire, and can be turned off.
