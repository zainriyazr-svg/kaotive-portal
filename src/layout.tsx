import type { Child } from 'hono/jsx'

export const Layout = (props: { title: string; children: Child }) => (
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
        form.inline button { width:auto; margin:0; padding:8px 14px; font-size:14px; background:#fff; color:var(--ink); border:1px solid var(--line); }
      `}</style>
    </head>
    <body>{props.children}</body>
  </html>
)
