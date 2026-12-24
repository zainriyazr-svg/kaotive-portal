import type { Child } from 'hono/jsx'
import type { User } from './types'
import { isStudio } from './access'

export type Brand = 'studio' | 'portal'

const NAV: { href: string; label: string; show: (u: User) => boolean }[] = [
  { href: '/', label: 'Work', show: (u) => u.role !== 'client' },
  { href: '/clients', label: 'Clients', show: isStudio },
  { href: '/team', label: 'Team', show: (u) => u.role === 'owner' },
  { href: '/finance', label: 'Finance', show: (u) => u.role === 'owner' },
  { href: '/', label: 'Home', show: (u) => u.role === 'client' },
  { href: '/onboarding', label: 'About you', show: (u) => u.role === 'client' },
]

export const Layout = (props: { title: string; children: Child; user?: User | null; brand?: Brand; at?: string }) => {
  const u = props.user
  const brand = props.brand ?? (u && u.role !== 'client' ? 'studio' : 'portal')
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="robots" content="noindex" />
        <meta name="theme-color" content="#0f0f0f" />
        <title>{`${props.title} · Kaotive ${brand === 'studio' ? 'Studio' : 'Portal'}`}</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="preload" href="/fonts/cal-sans-ui.woff2" as="font" type="font/woff2" crossorigin="" />
        <link rel="stylesheet" href="/app.css" />
        <script type="module" src="/app.js"></script>
      </head>
      <body>
        <a class="skip" href="#main">Skip to content</a>
        <header class="top">
          <div class="top-in">
            <a class="brand" href="/">
              <span class="word">kaotive<span class="dot">.</span></span>
              <span class="tag">{brand}</span>
            </a>
            {u && (
              <>
                <nav class="nav" aria-label="Main">
                  {NAV.filter((n) => n.show(u)).map((n) => (
                    <a href={n.href} aria-current={props.at === n.href ? 'page' : undefined}>{n.label}</a>
                  ))}
                </nav>
                <div class="who">
                  <span class="name">{u.name}</span>
                  <form method="post" action="/logout"><button class="btn quiet small" type="submit">Log out</button></form>
                </div>
              </>
            )}
          </div>
        </header>
        {props.children}
        <div id="live" class="sr" role="status"></div>
      </body>
    </html>
  )
}

/** Page heading that ends in the red Kaotive dot. */
export const Title = (props: { children: Child }) => <h1>{props.children}<span class="dot" aria-hidden="true">.</span></h1>
