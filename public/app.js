// Small helpers for the portal: uploads, dialogs, copy buttons. No framework, no build step.
const tell = (text) => { document.getElementById('live').textContent = text }

// ---------- Uploads: sent in parts, so one dropped connection only repeats one part ----------
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(path, options) {
  const res = await fetch(path, options)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(body.error || 'Upload failed.'), { final: res.status < 500 && res.status !== 429 })
  return body
}

function sendPart(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('PUT', url)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = (e) => onProgress(e.loaded)
    x.onload = () => (x.status < 300 ? resolve() : reject(new Error('The connection dropped.')))
    x.onerror = () => reject(new Error('The connection dropped.'))
    x.send(blob)
  })
}

async function upload(zone, file, job, progress) {
  if (!job.id) {
    const { id, partSize } = await api('/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliverable: zone.dataset.upload, category: zone.dataset.category, name: file.name, size: file.size }),
    })
    Object.assign(job, { id, partSize, next: 1 })
  }
  const count = Math.ceil(file.size / job.partSize)
  while (job.next <= count) {
    const start = (job.next - 1) * job.partSize
    const blob = file.slice(start, start + job.partSize)
    for (let attempt = 1; ; attempt++) {
      try {
        await sendPart(`/files/${job.id}/parts/${job.next}`, blob, (n) => progress((start + n) / file.size))
        break
      } catch (err) {
        if (attempt === 4) throw err
        await wait(1000 * 2 ** attempt)
      }
    }
    job.next++
  }
  await api(`/files/${job.id}/finish`, { method: 'POST' })
}

// The page reloads after an upload. Keep whatever was typed in the draft form.
const typed = [...document.querySelectorAll('form[action$="/submit"] textarea, form[action$="/submit"] input[type=url]')]
const draftKey = `draft:${location.pathname}`
const saved = JSON.parse(sessionStorage.getItem(draftKey) || '{}')
for (const el of typed) if (saved[el.name]) el.value = saved[el.name]
sessionStorage.removeItem(draftKey)
const refresh = () => {
  sessionStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(typed.map((el) => [el.name, el.value]))))
  location.reload()
}

let busy = 0
addEventListener('beforeunload', (e) => { if (busy) e.preventDefault() })

for (const zone of document.querySelectorAll('[data-upload]')) {
  const input = zone.querySelector('input')
  const list = zone.nextElementSibling
  let failed = 0

  const run = async (file, li, job) => {
    const bar = li.querySelector('i')
    const status = li.querySelector('span')
    try {
      status.textContent = 'Uploading'
      await upload(zone, file, job, (f) => {
        bar.style.transform = `scaleX(${f})`
        status.textContent = f < 1 ? `${Math.floor(f * 100)}%` : 'Finishing'
      })
      status.textContent = 'Done'
      return true
    } catch (err) {
      failed++
      status.className = 'bad'
      status.textContent = err.message
      tell(`${file.name}: ${err.message}`)
      if (!err.final) {
        const retry = Object.assign(document.createElement('button'), { type: 'button', className: 'btn ghost small', textContent: 'Try again' })
        retry.onclick = async () => {
          retry.remove(); failed--; status.className = ''
          busy++
          await run(file, li, job)
          busy--
          if (!busy && !failed) refresh()
        }
        li.append(retry)
      }
      return false
    }
  }

  const add = async (files) => {
    busy++
    tell(`Uploading ${files.length} file${files.length === 1 ? '' : 's'}`)
    const rows = [...files].map((file) => {
      const li = document.createElement('li')
      li.innerHTML = '<div class="row between"><b></b><span>Waiting</span></div><div class="bar"><i></i></div>'
      li.querySelector('b').textContent = file.name
      list.append(li)
      return [file, li, {}]
    })
    for (const r of rows) await run(...r)
    busy--
    if (!busy && !failed) refresh()
  }

  input.addEventListener('change', () => { if (input.files.length) { const f = [...input.files]; input.value = ''; add(f) } })
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over') })
  zone.addEventListener('dragleave', () => zone.classList.remove('over'))
  zone.addEventListener('drop', (e) => {
    e.preventDefault()
    zone.classList.remove('over')
    if (e.dataTransfer.files.length) add([...e.dataTransfer.files])
  })
}

// ---------- Search a list that is already on the page ----------
for (const box of document.querySelectorAll('[data-filter]')) {
  const rows = [...document.getElementById(box.dataset.filter).children]
  box.addEventListener('input', () => {
    const q = box.value.trim().toLowerCase()
    for (const r of rows) r.hidden = !r.textContent.toLowerCase().includes(q)
    tell(`${rows.filter((r) => !r.hidden).length} shown`)
  })
}

// ---------- Dialogs, copy, double-click protection ----------
document.addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open]')
  if (open) document.getElementById(open.dataset.open).showModal()
  if (e.target.closest('[data-close]')) e.target.closest('dialog').close()
  if (e.target.nodeName === 'DIALOG') e.target.close()
  const copy = e.target.closest('[data-copy]')
  if (copy) {
    const label = copy.textContent
    try {
      await navigator.clipboard.writeText(copy.dataset.copy)
      copy.textContent = 'Copied'
      tell('Copied')
    } catch {
      copy.textContent = 'Select the text to copy it'
    }
    setTimeout(() => { copy.textContent = label }, 2000)
  }
})
document.addEventListener('submit', (e) => {
  if (e.target.dataset.sent) return e.preventDefault()
  e.target.dataset.sent = '1'
})
addEventListener('pageshow', () => { for (const f of document.forms) delete f.dataset.sent })
