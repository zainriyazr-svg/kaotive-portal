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

`npm test` starts the app with an empty temporary database and walks a fake client through the whole flow, including the permission checks for every role. `test/finance.test.mjs` does the same for Finance. `npm run typecheck` checks types.

## Dashboard and tasks

In the interface everything is called a task. In the code there are two kinds: a **deliverable** (client work with versions and approvals) and a **task** (a step inside a deliverable, or a studio job with no client). Clients never see steps or studio jobs.

The studio home has two tabs, My tasks and All tasks, and either can be shown as a list or a board (`?tab=all`, `?as=board`, plus `view`, `client`, `who` and `day` filters). Both group work by stage. Work nobody has shows a "Take it" button. Cards open the work instead of dragging, because moving a stage means uploading, checking or approving.

Steps are an optional checklist inside a deliverable, one level only: type a line and press Enter, or paste a list. A person and a date are optional. Steps never get their own row, card, page or status. A person given a step sees its task under My tasks with "Your step", and a step's date counts in Due today and Overdue. A step that grows can be turned into its own task.

`/d/new` is the one form for new work. Picking a client's project creates a deliverable, picking Studio creates a studio task. Files added there are uploaded once the task exists, and stay with the team.

## Look

Everything visual is in `public/app.css` (`finance.css` adds only what Finance needs), with icons in `src/icons.tsx`. The team gets a sidebar on a computer and a tab bar on a phone. Clients get one slim bar, with the work beside the decision on a computer and stacked on a phone.

Colour means status and nothing else. Use `Chip` from `src/ui.tsx` with one of its tones, so every status keeps its colour and icon. The big tiles use the same tones, icons and words as the chips they count:

| Colour | Means |
| --- | --- |
| Blue | Being made |
| Violet | With us to check |
| Yellow | With the client, or waiting to be paid |
| Green | Done, approved or paid |
| Orange | On hold, or due soon |
| Red | Blocked or late |

Every task row and card starts with `Edge`, a 4px bar in the colour from `edgeTone()`: late is red, then a hold, then the stage. Clients see the edge in their own simple statuses, never that something is late.

People, clients and work types stay neutral. The dashboard tiles only light up when there is something in them.

## Projects

A project holds the tasks that finish something together (`src/routes/projects.tsx`). Database triggers in migration 0030 keep its status right: it completes when every task in it is delivered, and opens again when a task is added, restored or gets a new version. Retainer months only complete when someone says so, because more work can still come.

A task can also stand alone. In the database it still needs a project, so each client gets one hidden holder (`projects.single = 1`, named "Individual tasks") the first time. `project_name` is empty for those tasks, so screens show only the client.

Templates (`src/routes/templates.tsx`, migration 0031) hold the usual tasks for a kind of project. Anyone in the studio can edit them under Projects > Templates. A project copies the ticked tasks once, so later edits never touch it.

## How work moves

Client > project (or retainer month) > deliverable > versions. A deliverable goes To do, In progress, Internal review, Client review, Approved, Delivered.

Approval doesn't finish a task. It stays open, and can go overdue, until the final files are sent. Sending them from the portal lets the client download them. "Already sent another way" only records where they went. A freelancer's part ends at approval, because only the studio sends final files.

- A version is locked once submitted. Any change means a new version, which needs a fresh approval.
- Every stage change goes through `move()` in `src/data.ts`. It only applies if the deliverable is still on the version the person was looking at, so a stale page can't approve the wrong thing.
- Permission rules are all in `src/access.ts`. `clientBundle()` in `src/data.ts` removes everything internal before a client page is built.
- Comments can point at a spot, a moment in a video or a drawing. `src/marks.ts` checks what is sent and numbers the pins (1, 2, 3 for the client, A, B, C for internal notes). `public/marks.js` runs the video timeline, pins and drawing. Positions are stored from 0 to 1000 across and down, so they fit any screen.
- File storage is only touched in `src/storage.ts`, so files can move to another provider later.

## Finance (owner only)

Quotes, invoices, receipts, credit notes, retainers and payment tracking, in place of Zoho Invoice. It isn't full accounting: no bank matching, stock, or tax-ready profit and loss.

- Every route sits behind `requireOwner` in `src/routes/finance.tsx`. Other roles get "Not found". Finance figures are never joined into studio or client pages.
- Amounts are whole laari or cents. All sums are in `src/finance/money.ts`.
- A draft gets its number when it's issued. From then on, database triggers in migration 0010 refuse any change to it. Mistakes are voided or credited, and stay in the records.
- Expenses (`src/routes/expenses.tsx`, `src/finance/expenses.ts`) cover purchases, salaries and subscriptions, and stay editable. Monthly ones either wait under "To pay" or count by themselves on the day. "Left over" is money received minus money spent that month, per currency. It isn't accounting profit.
- Quotes start at KS-0016, after the last one in Zoho (KS-2026-0015).
- GST is off until it's turned on in Finance settings. Then invoices become tax invoices. Have an accountant check them against MIRA's rules first.
- PDFs are made by `src/finance/pdf-writer.ts`, which is small enough for the free plan's processing limit. It prints Latin letters only, so Thaana is refused when you save. The layout is in `src/finance/documents.ts`.
- The BML QR code is added in Finance settings from a picture. The browser reads it (`public/vendor/jsqr.js`), the server checks it's a real PayMV code (`src/finance/qr.ts`), and it's redrawn exactly as is on rufiyaa invoices. Like the bank details, it's frozen on each invoice when issued.
- Clients' transfer slips are kept in R2 under `finance/slips/` and are owner only. They need R2 turned on; payments work without it.
- Receipts and fully paid invoices get a PAID stamp. `/finance/docs/:id/pdf?original=1` gives the invoice without it.
- A cron job at 8 AM Maldives time drafts retainer invoices and emails the owner about overdue ones.
- Holding final files sets `projects.release_hold`. The team only sees "Release pending".

| Role | Can do |
| --- | --- |
| Owner | Everything, including the team page |
| Team | All studio work, including clearing internal review and sending to clients |
| Reviewer | See work and its tasks, leave internal notes |
| Freelancer | Only their assigned work: upload, submit for internal review. With just a task on it: open the work, add working files, mark the task done |
| Client | Only their own published work: comment, approve, request changes, download released files |

## Preview deploy

`npm run deploy:preview`, then `npx wrangler d1 execute kaotive-portal --remote --file scripts/demo-seed.sql`. Demo accounts (`team@`, `partner@`, `reviewer@`, `freelancer@` and `client@example.com`) see their login code on screen, so anyone with the address can get in. Uploads there are capped at 50 MB a file and 1 GB in total. Never set `PREVIEW_CODES` on the real portal, and never put real finance details on the preview.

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
