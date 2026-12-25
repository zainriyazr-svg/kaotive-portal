// Finance pages: adding lines, live totals and sharing PDFs. Totals here are only a preview, the server works them out again.
const cents = (v) => {
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(v.trim().replace(/,/g, ''))
  return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : 0
}
const show = (n) => (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

for (const form of document.querySelectorAll('[data-lines]')) {
  const box = form.querySelector('.fin-lines')
  const total = form.querySelector('[data-total]')
  const custom = form.querySelector('[data-custom]')
  const update = () => {
    let sub = 0
    for (const [i, row] of [...box.children].entries()) {
      const n = Math.round((cents(row.querySelector('[name=line_qty]').value) * cents(row.querySelector('[name=line_rate]').value)) / 100)
      row.querySelector('output').textContent = show(n)
      row.querySelector('legend').textContent = `Line ${i + 1}`
      sub += n
    }
    const d = cents(form.discount.value)
    const net = sub - Math.min(sub, form.discount_kind.value === 'percent' ? Math.round((sub * d) / 10000) : d)
    total.textContent = `${form.currency.value} ${show(net + Math.round((net * Number(form.dataset.tax)) / 10000))}`
    if (custom) custom.hidden = form.schedule.value !== 'custom'
  }
  form.addEventListener('input', update)
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-add-line]')) {
      const row = box.lastElementChild.cloneNode(true)
      for (const el of row.querySelectorAll('input, textarea')) el.value = el.name === 'line_qty' ? '1' : ''
      box.append(row)
      row.querySelector('input').focus()
      update()
    }
    const gone = e.target.closest('[data-remove-line]')
    if (gone && box.children.length > 1) {
      gone.closest('.fin-line').remove()
      box.lastElementChild.querySelector('input').focus()
      update()
    }
  })
  update()
}

// On phones, "Share PDF" opens the share sheet, so the file can go straight into a WhatsApp chat.
// The file is fetched when a finger touches the button, because the share sheet must open right after the tap.
const probe = new File([''], 'a.pdf', { type: 'application/pdf' })
if (navigator.canShare?.({ files: [probe] })) {
  for (const btn of document.querySelectorAll('[data-share]')) {
    btn.hidden = false
    let file
    const load = () => (file ??= fetch(btn.dataset.share).then(async (r) => {
      if (!r.ok) throw new Error()
      return new File([await r.blob()], btn.dataset.name, { type: 'application/pdf' })
    }))
    btn.addEventListener('pointerdown', () => load().catch(() => { file = undefined }))
    btn.addEventListener('click', async () => {
      try {
        await navigator.share({ files: [await load()] })
      } catch (err) {
        if (err.name !== 'AbortError') location.href = btn.dataset.share
      }
    })
  }
}

// ---------- One picture: drop, paste or choose ----------
const zones = [...document.querySelectorAll('[data-slip]')]
const say = (text) => { const live = document.getElementById('live'); if (live) live.textContent = text }

function put(zone, file) {
  const input = zone.querySelector('input')
  const ok = input.accept.split(',').includes(file.type)
  const picked = zone.querySelector('.fin-picked')
  picked.hidden = false
  const text = picked.querySelector('span'), img = picked.querySelector('img')
  img.hidden = true
  if (!ok) { input.value = ''; text.textContent = `${file.name || 'That'} isn't a type we can use.`; say(text.textContent); return }
  const box = new DataTransfer()
  box.items.add(file)
  input.files = box.files
  text.textContent = file.name || 'Pasted picture'
  say(`Added ${text.textContent}`)
  if (file.type.startsWith('image/')) {
    const r = new FileReader()
    r.onload = () => { img.src = r.result; img.hidden = false; if (zone.dataset.qr) readQr(zone, r.result) }
    r.readAsDataURL(file)
  }
}

/** Finds the QR code in the picture, here in the browser. Only the text inside it is sent. */
function readQr(zone, src) {
  const form = zone.closest('form'), says = form.querySelector('[data-qr-says]')
  says.textContent = 'Reading the code…'
  const pic = new Image()
  pic.onload = () => {
    let found = null
    for (const side of [1000, 600, 1600]) {
      const k = Math.min(1, side / Math.max(pic.width, pic.height))
      const cv = Object.assign(document.createElement('canvas'), { width: Math.round(pic.width * k), height: Math.round(pic.height * k) })
      const g = cv.getContext('2d')
      g.drawImage(pic, 0, 0, cv.width, cv.height)
      found = window.jsQR?.(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height)
      if (found?.data) break
    }
    if (!found?.data) { says.textContent = "We couldn't find a QR code in that picture. Try a sharper one."; return }
    form.payload.value = found.data
    form.querySelector('input[type=file]').disabled = true
    form.submit()
  }
  pic.src = src
}

for (const zone of zones) {
  const input = zone.querySelector('input'), drop = zone.querySelector('.drop')
  input.addEventListener('change', () => { if (input.files[0]) put(zone, input.files[0]) })
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over') })
  drop.addEventListener('dragleave', () => drop.classList.remove('over'))
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) put(zone, e.dataTransfer.files[0]) })
  zone.querySelector('[data-slip-clear]').addEventListener('click', () => { input.value = ''; zone.querySelector('.fin-picked').hidden = true })
  // Phones have no Ctrl+V, so they get a button.
  const paste = zone.querySelector('[data-slip-paste]')
  if (navigator.clipboard?.read && matchMedia('(pointer: coarse)').matches) {
    paste.hidden = false
    paste.addEventListener('click', async () => {
      try {
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((t) => t.startsWith('image/'))
          if (type) return put(zone, new File([await item.getType(type)], 'Pasted picture', { type }))
        }
        paste.textContent = 'No picture copied yet'
      } catch {
        paste.textContent = "Couldn't paste. Tap the box to choose it"
      }
      setTimeout(() => { paste.textContent = 'Paste picture' }, 2500)
    })
  }
}
document.addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.files ?? [])][0]
  const zone = document.activeElement?.closest?.('[data-slip]') ?? zones.find((z) => z.offsetParent)
  if (!file || !zone) return
  e.preventDefault()
  put(zone, file)
})
// A picture dropped beside the box shouldn't open over the page.
if (zones.length) for (const type of ['dragover', 'drop']) addEventListener(type, (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() })

// ---------- Quick add ----------
const flowForm = document.querySelector('[data-flow]')
if (flowForm) {
  // Only the kinds on screen count, so a hidden choice never blocks Save.
  const match = () => { for (const f of flowForm.querySelectorAll('[data-for]')) f.disabled = f.dataset.for !== flowForm.elements.flow.value }
  flowForm.addEventListener('change', match)
  addEventListener('pageshow', match)
  match()
}
