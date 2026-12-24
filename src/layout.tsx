import type { Child } from 'hono/jsx'
import type { User } from './types'
import { isStudio } from './access'
import { Icon, type IconName } from './icons'
import { ROLE_LABEL } from './util'

export type Brand = 'studio' | 'portal'

type NavItem = { href: string; label: string; icon: IconName; show: (u: User) => boolean }
const STUDIO_NAV: NavItem[] = [
  { href: '/', label: 'Work', icon: 'work', show: () => true },
  { href: '/board', label: 'Board', icon: 'board', show: (u) => u.role !== 'freelancer' },
  { href: '/clients', label: 'Clients', icon: 'clients', show: isStudio },
  { href: '/finance', label: 'Finance', icon: 'finance', show: (u) => u.role === 'owner' },
]
// Used rarely, so on a phone it lives behind your initials instead of in the tab bar.
const TEAM: NavItem = { href: '/team', label: 'Team', icon: 'team', show: (u) => u.role === 'owner' }
const CLIENT_NAV: NavItem[] = [
  { href: '/', label: 'Home', icon: 'home', show: () => true },
  { href: '/onboarding', label: 'About you', icon: 'about', show: () => true },
]

const NEW: (Omit<NavItem, 'show'> & { help: string; owner?: boolean })[] = [
  { href: '/d/new', label: 'Deliverable', help: 'A post, video or design the client approves', icon: 'image' },
  { href: '/t/new', label: 'Task', help: 'A step for one of you', icon: 'task' },
  { href: '/clients/new', label: 'Client', help: 'Once they have agreed', icon: 'clients' },
  { href: '/finance/new?kind=quote', label: 'Quote', help: 'Turns into invoices when they accept', icon: 'quote', owner: true },
  { href: '/finance/new?kind=invoice', label: 'Invoice', help: 'For work without a quote', icon: 'receipt', owner: true },
]

export const initials = (name: string) => {
  const words = name.replace(/\(.*?\)/g, '').trim().split(/\s+/)
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase()
}
/** Initials for a person (round) or a client (square). Decorative, so always put the name nearby. */
export const Avatar = (props: { name: string; square?: boolean; big?: boolean }) => (
  <span class={`av ${props.square ? 'sq' : ''} ${props.big ? 'big' : ''}`} aria-hidden="true">{initials(props.name)}</span>
)

const Word = (props: { brand: Brand }) => (
  <a class="brand" href="/">
    <span class="word">kaotive<span class="dot">.</span></span>
    <span class="tag">{props.brand}</span>
  </a>
)
const Links = (props: { items: NavItem[]; at?: string }) => (
  <>{props.items.map((n) => <a href={n.href} aria-current={props.at === n.href ? 'page' : undefined}><Icon name={n.icon} size={20} /><span>{n.label}</span></a>)}</>
)
const LogOut = (props: { small?: boolean }) => (
  <form method="post" action="/logout">
    {props.small
      ? <button class="icon-btn" type="submit" aria-label="Log out" title="Log out"><Icon name="logout" /></button>
      : <button class="btn ghost block" type="submit"><Icon name="logout" />Log out</button>}
  </form>
)

/** Team side: a sidebar on a computer, a tab bar on a phone. */
const StudioFrame = (props: { u: User; at?: string; children: Child }) => {
  const { u, at } = props
  const nav = STUDIO_NAV.filter((n) => n.show(u))
  const studio = isStudio(u)
  const half = Math.ceil(nav.length / 2)
  return (
    <>
      <header class="side">
        <Word brand="studio" />
        {studio && <button class="btn side-new" type="button" data-open="new"><Icon name="plus" />New</button>}
        <nav class="side-nav" aria-label="Main"><Links items={TEAM.show(u) ? [...nav, TEAM] : nav} at={at} /></nav>
        <div class="me">
          <Avatar name={u.name} />
          <div class="me-name"><strong class="clip">{u.name}</strong><span class="small muted">{ROLE_LABEL[u.role]}</span></div>
          <LogOut small />
        </div>
        <button class="me-btn" type="button" data-open="me" aria-label="Your account"><Avatar name={u.name} /></button>
      </header>
      {props.children}
      {nav.length > 1 && (
        <nav class="tabs" aria-label="Main">
          <Links items={nav.slice(0, half)} at={at} />
          {studio && <button class="tab-new" type="button" data-open="new" aria-label="New"><Icon name="plus" size={24} /></button>}
          <Links items={nav.slice(half)} at={at} />
        </nav>
      )}
      {studio && (
        <dialog id="new" class="sheet" aria-labelledby="new-h">
          <div class="row between"><h2 id="new-h">Add something new</h2><button class="icon-btn" type="button" data-close aria-label="Close"><Icon name="plus" /></button></div>
          <ul class="choices">
            {NEW.filter((n) => !n.owner || u.role === 'owner').map((n) => (
              <li><a href={n.href}><span class="tile"><Icon name={n.icon} size={20} /></span><span><strong>{n.label}</strong><span class="small muted">{n.help}</span></span></a></li>
            ))}
          </ul>
        </dialog>
      )}
      <dialog id="me" class="sheet" aria-labelledby="me-h">
        <div class="row between"><div class="row"><Avatar name={u.name} big /><div><h2 id="me-h">{u.name}</h2><span class="small muted">{ROLE_LABEL[u.role]}</span></div></div><button class="icon-btn" type="button" data-close aria-label="Close"><Icon name="plus" /></button></div>
        <div class="stack tight">
          {TEAM.show(u) && <a class="btn ghost block" href={TEAM.href}><Icon name={TEAM.icon} />{TEAM.label}</a>}
          <LogOut />
        </div>
      </dialog>
    </>
  )
}

/** Client side: one slim bar, so the work is the first thing they see. */
const ClientFrame = (props: { u?: User | null; at?: string; brand: Brand; children: Child }) => (
  <>
    <header class="top">
      <div class="top-in">
        <Word brand={props.brand} />
        {props.u && (
          <>
            <nav class="top-nav" aria-label="Main"><Links items={CLIENT_NAV} at={props.at} /></nav>
            <LogOut small />
          </>
        )}
      </div>
    </header>
    {props.children}
  </>
)

export const Layout = (props: { title: string; children: Child; user?: User | null; brand?: Brand; at?: string }) => {
  const u = props.user
  const team = !!u && u.role !== 'client'
  const brand = props.brand ?? (team ? 'studio' : 'portal')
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
      <body class={team ? 'studio' : 'portal'}>
        <a class="skip" href="#main">Skip to content</a>
        {team ? <StudioFrame u={u} at={props.at}>{props.children}</StudioFrame> : <ClientFrame u={u} at={props.at} brand={brand}>{props.children}</ClientFrame>}
        <div id="live" class="sr" role="status"></div>
      </body>
    </html>
  )
}

/** Page heading that ends in the red Kaotive dot. */
export const Title = (props: { children: Child }) => <h1>{props.children}<span class="dot" aria-hidden="true">.</span></h1>
