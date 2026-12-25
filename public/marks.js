// Comments on an exact spot, moment or drawing. The server renders the pins; this places, opens and adds them.
const NS = 'http://www.w3.org/2000/svg'
const form = document.querySelector('.composer')
const box = form?.querySelector('textarea')
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`
const clamp = (n) => Math.max(0, Math.min(1000, Math.round(n)))
const figures = [...document.querySelectorAll('.media figure[data-kind=image], .media figure[data-kind=video]')]
let open = null // the comment being written: { fig, tool, spot, strokes }
let active = null // the pin being looked at

const videoOf = (fig) => fig.querySelector('video')
const pinsOf = (fig) => [...fig.querySelectorAll('.pins .pin')]
const smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'

// ---------- Drawing on the picture ----------
function ink(fig, strokes) {
  const svg = fig.querySelector('.ink')
  svg.replaceChildren()
  for (const s of strokes) {
    let d = ''
    for (let i = 0; i < s.length; i += 2) d += `${i ? 'L' : 'M'}${s[i]} ${s[i + 1]}`
    for (const c of ['under', 'over']) {
      const p = document.createElementNS(NS, 'path')
      p.setAttribute('d', d)
      p.setAttribute('class', c)
      svg.append(p)
    }
  }
}

// ---------- Looking at a comment ----------
function peek(fig, pin) {
  fig.querySelector('.peek')?.remove()
  if (!pin) return
  const el = document.createElement('div')
  el.className = 'peek'
  el.innerHTML = '<span></span><div><b class="small"></b><p class="pre"></p></div><button type="button" class="icon-btn" aria-label="Close">\u00d7</button>'
  el.firstChild.className = `pin ${pin.classList.contains('client') ? 'client' : 'internal'}`
  el.firstChild.textContent = pin.textContent
  el.querySelector('b').textContent = pin.dataset.by + (pin.dataset.at ? ` at ${clock(pin.dataset.at / 1000)}` : '')
  el.querySelector('p').textContent = pin.dataset.text
  el.querySelector('button').onclick = () => { leave(); pin.focus() }
  fig.querySelector('.player, .frame + *')?.before(el)
}
function leave() {
  if (!active) return
  const { fig, pin } = active
  active = null
  pin.classList.remove('on')
  document.querySelector('.msg.on')?.classList.remove('on')
  peek(fig, null)
  ink(fig, [])
  atTime(fig)
}
function look(pin, scroll) {
  const fig = pin.closest('figure')
  if (open) close()
  leave()
  active = { fig, pin }
  const video = videoOf(fig)
  if (video) {
    video.pause()
    seek(fig, pin.dataset.at / 1000)
  }
  pin.classList.add('on')
  document.querySelector(`[data-goto="${pin.dataset.mark}"]`)?.closest('.msg').classList.add('on')
  ink(fig, pin.dataset.drawing ? JSON.parse(pin.dataset.drawing) : [])
  peek(fig, pin)
  atTime(fig)
  if (scroll) fig.scrollIntoView({ block: fig.offsetHeight > innerHeight ? 'start' : 'center', behavior: smooth })
}

// ---------- Video: our own controls, so comments can sit on the timeline ----------
function seek(fig, t) {
  const video = videoOf(fig)
  if (video.readyState) video.currentTime = Math.min(t, video.duration || t)
  else video.addEventListener('loadedmetadata', () => { video.currentTime = t }, { once: true })
}
/** Pins show while the video is at their moment. */
function atTime(fig) {
  const video = videoOf(fig)
  if (!video) return
  const t = video.currentTime
  const at = clock(t)
  fig.querySelector('.time b').textContent = at
  const now = fig.querySelector('[data-now]')
  if (now) now.textContent = at
  const range = fig.querySelector('.scrub input')
  if (video.duration) {
    range.value = t
    range.style.setProperty('--p', `${(t / video.duration) * 100}%`)
    range.setAttribute('aria-valuetext', `${at} of ${clock(video.duration)}`)
  }
  for (const p of pinsOf(fig)) p.hidden = active?.pin !== p && Math.abs(p.dataset.at / 1000 - t) > 0.4
  if (open?.fig === fig) hint()
}
function dots(fig) {
  const video = videoOf(fig)
  if (!video?.duration) return
  const line = fig.querySelector('.dots-line')
  // Markers close in time are nudged apart, so none hides another.
  const pins = pinsOf(fig).sort((a, b) => a.dataset.at - b.dataset.at)
  const wide = line.clientWidth || 1
  const gap = Math.min(25, wide / Math.max(1, pins.length - 1))
  const left = pins.map((p) => Math.min(1, p.dataset.at / 1000 / video.duration) * wide)
  for (let i = 1; i < left.length; i++) left[i] = Math.max(left[i], left[i - 1] + gap)
  for (let i = left.length - 1, max = wide; i >= 0; i--, max -= gap) left[i] = Math.min(left[i], max)
  line.replaceChildren(...pins.map((p, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `dot-at ${p.classList.contains('client') ? 'client' : 'internal'}`
    b.style.left = `${(left[i] / wide) * 100}%`
    b.textContent = p.textContent
    b.setAttribute('aria-label', p.getAttribute('aria-label'))
    b.onclick = () => look(p)
    return b
  }))
}
addEventListener('resize', () => figures.forEach(dots))
for (const fig of figures) {
  const video = videoOf(fig)
  if (!video) continue
  const bar = fig.querySelector('.player')
  const range = bar.querySelector('input')
  const play = bar.querySelector('[data-play]')
  const mute = bar.querySelector('[data-mute]')
  video.controls = false
  bar.hidden = false
  const ready = () => {
    if (!Number.isFinite(video.duration)) return
    range.max = video.duration
    range.step = 0.04 // about one frame, so the arrow keys step through the video
    bar.querySelector('.time span').textContent = clock(video.duration)
    dots(fig)
    atTime(fig)
  }
  if (video.readyState) ready()
  video.addEventListener('loadedmetadata', ready)
  for (const e of ['timeupdate', 'seeked']) video.addEventListener(e, () => atTime(fig))
  const state = () => {
    bar.classList.toggle('playing', !video.paused)
    play.setAttribute('aria-label', video.paused ? 'Play' : 'Pause')
  }
  video.addEventListener('play', () => { state(); leave(); if (open?.fig === fig) close() })
  video.addEventListener('pause', state)
  play.onclick = () => (video.paused ? video.play() : video.pause())
  let resume = false
  range.addEventListener('pointerdown', () => { resume = !video.paused; video.pause() })
  range.addEventListener('input', () => { leave(); video.currentTime = range.value })
  range.addEventListener('change', () => { if (resume) video.play(); resume = false })
  mute.onclick = () => {
    video.muted = !video.muted
    mute.setAttribute('aria-pressed', String(!video.muted))
  }
  bar.querySelector('[data-full]').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else if (fig.requestFullscreen) fig.requestFullscreen()
    else video.webkitEnterFullscreen?.() // iPhone
  }
}

// ---------- Writing a comment ----------
function hint() {
  const { fig, tool, spot, strokes } = open
  const video = videoOf(fig)
  form.elements.at_ms.value = video ? Math.round(video.currentTime * 1000) : ''
  form.elements.x.value = spot ? spot[0] : ''
  form.elements.y.value = spot ? spot[1] : ''
  form.elements.drawing.value = strokes.length ? JSON.stringify(strokes) : ''
  form.querySelector('[data-hint]').textContent =
    `${video ? `At ${clock(video.currentTime)}. ` : ''}${tool === 'draw' ? (strokes.length ? '' : 'Draw on it with your finger or mouse.') : spot ? '' : 'Tap the spot you mean.'}`
  form.querySelector('[data-undo]').hidden = !strokes.length
  let pin = fig.querySelector('.pin.new')
  if (!spot) return pin?.remove()
  if (!pin) {
    pin = document.createElement('span')
    pin.className = 'pin new'
    fig.querySelector('.canvas').append(pin)
  }
  pin.style.setProperty('--x', `${spot[0] / 10}%`)
  pin.style.setProperty('--y', `${spot[1] / 10}%`)
}
function use(tool) {
  open.tool = tool
  open.fig.classList.toggle('drawing', tool === 'draw')
  for (const b of form.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool))
  hint()
}
/** Brings the whole picture into view, ready to tap or draw on. */
function show(fig) {
  const canvas = fig.querySelector('.canvas')
  const r = canvas.getBoundingClientRect()
  if (r.top < 0 || r.bottom > innerHeight) canvas.scrollIntoView({ block: 'start', behavior: smooth })
}
function begin(fig, tool, spot = null) {
  leave()
  if (open && open.fig !== fig) close(true)
  videoOf(fig)?.pause()
  if (!open) {
    open = { fig, tool, spot, strokes: [] }
    form.elements.file_id.value = fig.dataset.file
    fig.querySelector('.mark-bar').after(form)
    fig.querySelector('.mark-bar').hidden = true
    form.querySelector('.error').hidden = true
    form.hidden = false
    document.body.classList.add('marking')
  } else if (spot) open.spot = spot
  use(tool)
  if (!spot) return show(fig)
  if (tool === 'spot') box.focus({ preventScroll: true })
  form.scrollIntoView({ block: 'nearest', behavior: smooth })
}
/** Closes the box. The words are kept if the person only moved to another picture. */
function close(keepText) {
  const { fig } = open
  open = null
  fig.querySelector('.pin.new')?.remove()
  fig.classList.remove('drawing')
  ink(fig, [])
  form.hidden = true
  fig.querySelector('.mark-bar').hidden = false
  document.body.classList.remove('marking')
  if (!keepText) box.value = ''
}

for (const fig of figures) {
  if (!fig.dataset.file) continue
  const canvas = fig.querySelector('.canvas')
  const bar = fig.querySelector('.mark-bar')
  const point = (e) => {
    const r = canvas.getBoundingClientRect()
    return [clamp(((e.clientX - r.left) / r.width) * 1000), clamp(((e.clientY - r.top) / r.height) * 1000)]
  }
  if (bar) {
    bar.hidden = false
    fig.classList.add('can-mark')
    for (const b of bar.querySelectorAll('[data-tool]')) b.onclick = () => begin(fig, b.dataset.tool)
  }
  canvas.addEventListener('click', (e) => {
    const pin = e.target.closest('.pins .pin')
    if (pin) return active?.pin === pin ? leave() : look(pin)
    if (fig.classList.contains('drawing')) return
    const video = videoOf(fig)
    if (video && open?.fig !== fig) return video.paused ? video.play() : video.pause()
    if (bar) begin(fig, 'spot', point(e))
  })
  let stroke = null
  canvas.addEventListener('pointerdown', (e) => {
    if (!fig.classList.contains('drawing') || !e.isPrimary || e.button) return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    const p = point(e)
    stroke = [...p, ...p] // a tap leaves a dot
    open.strokes.push(stroke)
    ink(fig, open.strokes)
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!stroke) return
    const [x, y] = point(e)
    if (Math.hypot(x - stroke.at(-2), y - stroke.at(-1)) < 5 || stroke.length > 1200) return
    stroke.push(x, y)
    ink(fig, open.strokes)
  })
  for (const e of ['pointerup', 'pointercancel']) canvas.addEventListener(e, () => { if (stroke) { stroke = null; hint() } })
}

/** Takes the new pins and conversation from a fresh copy of this page, so the video and scroll position stay put. */
async function refresh() {
  const res = await fetch(location.href, { headers: { Accept: 'text/html' } })
  if (!res.ok) return location.reload()
  const page = new DOMParser().parseFromString(await res.text(), 'text/html')
  for (const el of document.querySelectorAll('[data-live]')) {
    const next = page.querySelector(`[data-live="${el.dataset.live}"]`)
    if (next) el.replaceWith(document.adoptNode(next))
  }
  for (const fig of figures) if (videoOf(fig)) { dots(fig); atTime(fig) }
  const said = !!document.querySelector('[data-said]')
  for (const el of document.querySelectorAll('[data-if-said]')) el.hidden = !said
  const note = document.getElementById('note_c')
  if (note) note.required = !said
}

if (form) {
  const error = form.querySelector('.error')
  const send = form.querySelector('[type=submit]')
  for (const b of form.querySelectorAll('[data-tool]')) b.onclick = () => { use(b.dataset.tool); show(open.fig) }
  form.querySelector('[data-undo]').onclick = () => { open.strokes.pop(); ink(open.fig, open.strokes); hint() }
  form.querySelector('[data-cancel]').onclick = () => close()
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit()
  })
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (send.disabled) return
    const fail = (text) => { error.textContent = text; error.hidden = false }
    if (!box.value.trim() && !open.strokes.length) { fail('Write something, or draw on it.'); return box.focus() }
    hint()
    send.disabled = true
    error.hidden = true
    try {
      const res = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)) })
      const problem = new URL(res.url).searchParams.get('error')
      if (!res.ok || problem || new URL(res.url).pathname === '/login') return fail(problem ?? 'That did not send. Reload the page and try again.')
      close()
      document.getElementById('live').textContent = 'Comment sent'
      await refresh()
    } catch {
      fail('No connection. Your comment is still here, so try again.')
    } finally {
      send.disabled = false
    }
  })
  addEventListener('beforeunload', (e) => { if (open && (box.value.trim() || open.strokes.length)) e.preventDefault() })
}

// ---------- From the conversation to the spot ----------
document.addEventListener('click', (e) => {
  const link = e.target.closest('[data-goto]')
  const pin = link && document.querySelector(`.pins [data-mark="${link.dataset.goto}"]`)
  if (!pin) return // it's on another version, so the link opens that one
  e.preventDefault()
  look(pin, true)
})
const wanted = location.hash.length > 1 && document.querySelector(`.pins [data-mark="${CSS.escape(location.hash.slice(1))}"]`)
if (wanted) look(wanted, true)
