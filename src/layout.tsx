import type { Child } from 'hono/jsx'

import type { User } from './types'

export const Layout = (props: { title: string; children: Child; user?: User | null; wide?: boolean }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="robots" content="noindex" />
      <title>{props.title} · Kaotive</title>
      <style>{`
        :root { --ink:#111; --muted:#666; --line:#e5e5e5; --bg:#fafafa; --accent:#111; }
        * { box-sizing: border-box; }
        body { margin:0; font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; color:var(--ink); background:var(--bg); }
        main { max-width: 420px; margin: 0 auto; padding: 48px 20px; }
        main.wide { max-width: 960px; }
        h1 { font-size: 24px; margin: 0 0 8px; }
        p.muted { color: var(--muted); margin-top: 0; }
        label { display:block; font-size:14px; font-weight:600; margin: 16px 0 6px; }
        input { width:100%; font-size:18px; padding:12px 14px; border:1px solid var(--line); border-radius:10px; background:#fff; }
        input.code { letter-spacing: 6px; text-align:center; font-size:24px; }
        button { width:100%; margin-top:16px; padding:14px; font-size:16px; font-weight:600; border:0; border-radius:10px; background:var(--accent); color:#fff; cursor:pointer; }
        .error { background:#fdecec; color:#8a1f1f; padding:10px 14px; border-radius:10px; margin-top:16px; }
        .card { background:#fff; border:1px solid var(--line); border-radius:14px; padding:20px; margin-top:16px; }
        header.top { display:flex; justify-content:space-between; align-items:center; }
        a { color: inherit; }
        nav.bar { display:flex; gap:16px; align-items:center; padding:12px 20px; background:#fff; border-bottom:1px solid var(--line); font-size:15px; }
        nav.bar a { text-decoration:none; } nav.bar .brand { font-weight:800; }
        nav.bar .spacer { flex:1 } nav.bar .who { color:var(--muted); }
        @media (max-width:600px){ nav.bar .who { display:none } }
        main.wide { padding-top: 28px; }
        textarea, select { width:100%; font:inherit; font-size:16px; padding:12px 14px; border:1px solid var(--line); border-radius:10px; background:#fff; }
        textarea { min-height: 90px; }
        input:not(.code) { font-size:16px; }
        .help { color:var(--muted); font-size:13px; margin:-2px 0 6px; }
        .req { color:#b33; }
        table { width:100%; border-collapse:collapse; background:#fff; border:1px solid var(--line); border-radius:14px; overflow:hidden; }
        th, td { text-align:left; padding:12px 14px; border-bottom:1px solid var(--line); font-size:15px; }
        th { font-size:13px; color:var(--muted); font-weight:600; background:#fcfcfc; }
        tr:last-child td { border-bottom:0; }
        .pill { display:inline-block; padding:2px 10px; border-radius:999px; font-size:12px; font-weight:600; background:#eee; }
        .pill.submitted, .pill.active, .pill.partner { background:#e3f5e8; color:#1d6b35; }
        .pill.in_progress, .pill.onboarding, .pill.pending { background:#fff4d6; color:#7a5800; }
        .pill.not_started, .pill.paused { background:#f0f0f0; color:#555; }
        .row { display:flex; gap:12px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
        .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:0 16px; }
        @media (max-width:700px){ .grid2 { grid-template-columns:1fr } }
        a.btn, button.btn { display:inline-block; width:auto; margin:0; padding:10px 16px; border-radius:10px; background:var(--accent); color:#fff; text-decoration:none; font-weight:600; font-size:15px; }
        button.secondary { background:#fff; color:var(--ink); border:1px solid var(--line); }
        .notice { background:#eef5ff; color:#1b3d6e; padding:10px 14px; border-radius:10px; margin-top:16px; }
        dl { margin:0; } dt { font-size:13px; color:var(--muted); margin-top:12px; } dd { margin:2px 0 0; white-space:pre-wrap; }
        h2 { font-size:18px; margin:0 0 4px; }
        .actions { display:flex; gap:10px; margin-top:16px; } .actions button { width:auto; flex:1; }
        form.inline button { width:auto; margin:0; padding:8px 14px; font-size:14px; background:#fff; color:var(--ink); border:1px solid var(--line); }
      `}</style>
    </head>
    <body>
      {props.user && (
        <nav class="bar">
          <a href="/" class="brand">Kaotive</a>
          {props.user.role !== 'client' && <a href="/clients">Clients</a>}
          {props.user.role === 'client' && <a href="/onboarding">Onboarding</a>}
          <span class="spacer" />
          <span class="who">{props.user.name}</span>
          <form method="post" action="/logout" class="inline"><button type="submit">Log out</button></form>
        </nav>
      )}
      {props.children}
    </body>
  </html>
)
