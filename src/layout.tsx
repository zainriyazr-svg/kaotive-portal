import type { Child } from 'hono/jsx'
import type { User } from './types'
import { isStudio } from './access'
import { Icon, type IconName } from './icons'
import { ROLE_LABEL } from './util'

export type Brand = 'studio' | 'portal'

type NavItem = { href: string; label: string; icon: IconName; show: (u: User) => boolean }
const STUDIO_NAV: NavItem[] = [
  { href: '/', label: 'Tasks', icon: 'task', show: () => true },
  { href: '/p', label: 'Projects', icon: 'folder', show: (u) => u.role !== 'freelancer' },
  { href: '/clients', label: 'Clients', icon: 'clients', show: isStudio },
  { href: '/finance', label: 'Finance', icon: 'finance', show: (u) => u.role === 'owner' },
  { href: '/team', label: 'Team', icon: 'team', show: (u) => u.role === 'owner' },
]
const CLIENT_NAV: NavItem[] = [
  { href: '/', label: 'Home', icon: 'home', show: () => true },
  { href: '/onboarding', label: 'About you', icon: 'about', show: () => true },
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
  const owner = u.role === 'owner' // expenses include salaries, so nobody else gets a hint of them
  // The team page is rarely needed, so on a phone it sits in the account menu and the tabs stay easy to hit.
  const tabs = nav.filter((n) => n.href !== '/team')
  const half = Math.ceil(tabs.length / 2)
  return (
    <>
      <header class="side">
        <Word brand="studio" />
        {owner
          ? <button class="btn side-new" type="button" data-open="new"><Icon name="plus" />New</button>
          : studio && <a class="btn side-new" href="/d/new"><Icon name="plus" />New task</a>}
        <nav class="side-nav" aria-label="Main"><Links items={nav} at={at} /></nav>
        <div class="me">
          <Avatar name={u.name} />
          <div class="me-name"><strong class="clip">{u.name}</strong><span class="small muted">{ROLE_LABEL[u.role]}</span></div>
          <LogOut small />
        </div>
        <button class="me-btn" type="button" data-open="me" aria-label="Your account"><Avatar name={u.name} /></button>
      </header>
      {props.children}
      {tabs.length > 1 && (
        <nav class="tabs" aria-label="Main">
          <Links items={tabs.slice(0, half)} at={at} />
          {owner
            ? <button class="tab-new" type="button" data-open="new" aria-label="New"><Icon name="plus" size={24} /></button>
            : studio && <a class="tab-new" href="/d/new" aria-label="New task"><Icon name="plus" size={24} /></a>}
          <Links items={tabs.slice(half)} at={at} />
        </nav>
      )}
      {owner && (
        <dialog id="new" class="sheet" aria-labelledby="new-h">
          <div class="row between"><h2 id="new-h">Add something new</h2><button class="icon-btn" type="button" data-close aria-label="Close"><Icon name="plus" /></button></div>
          <ul class="choices">
            <li><a href="/d/new"><span class="tile"><Icon name="task" size={20} /></span><span><strong>New task</strong><span class="small muted">Work for a client or the studio</span></span></a></li>
            <li><a href="/p/new"><span class="tile"><Icon name="folder" size={20} /></span><span><strong>New project</strong><span class="small muted">Several tasks that finish something together</span></span></a></li>
            <li><a href="/finance/expenses/new"><span class="tile"><Icon name="receipt" size={20} /></span><span><strong>Add expense</strong><span class="small muted">Something you bought, a salary or a bill</span></span></a></li>
          </ul>
        </dialog>
      )}
      <dialog id="me" class="sheet" aria-labelledby="me-h">
        <div class="row between"><div class="row"><Avatar name={u.name} big /><div><h2 id="me-h">{u.name}</h2><span class="small muted">{ROLE_LABEL[u.role]}</span></div></div><button class="icon-btn" type="button" data-close aria-label="Close"><Icon name="plus" /></button></div>
        <div class="stack tight">
          {owner && <a class="btn ghost block" href="/team"><Icon name="team" />Team</a>}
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
        <script type="module" src="/marks.js"></script>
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
