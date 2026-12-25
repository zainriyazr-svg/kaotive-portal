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

/** `to` says where the file belongs: { deliverable, category } or { task }. */
async function upload(to, file, job, progress) {
  if (!job.id) {
    const { id, partSize } = await api('/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...to, name: file.name, size: file.size }),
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
      await upload({ deliverable: zone.dataset.deliverable, task: zone.dataset.task, category: zone.dataset.category }, file, job, (f) => {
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

// ---------- New task: pick files first, upload them once the task exists ----------
for (const form of document.querySelectorAll('[data-create]')) {
  const zone = form.querySelector('[data-pick]')
  const input = zone.querySelector('input')
  const list = form.querySelector('.picked')
  const button = form.querySelector('[type=submit]')
  const error = form.querySelector('.error')
  let picked = []

  const add = (files) => {
    for (const file of files) {
      const li = document.createElement('li')
      li.innerHTML = '<span class="tile"></span><div class="name"><b></b><span class="small muted"></span><div class="bar"><i></i></div></div><button class="icon-btn" type="button">\u00d7</button>'
      li.querySelector('b').textContent = file.name
      li.querySelector('.muted').textContent = file.size < 1048576 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1048576).toFixed(1)} MB`
      li.querySelector('.tile').textContent = file.name.includes('.') ? file.name.split('.').pop().slice(0, 4).toUpperCase() : 'FILE'
      if (file.type.startsWith('image/') && file.size < 12e6) {
        const reader = new FileReader()
        reader.onload = () => { const img = new Image(); img.alt = ''; img.src = reader.result; li.querySelector('.tile').replaceChildren(img) }
        reader.readAsDataURL(file)
      }
      const item = { file, li, job: {} }
      const remove = li.querySelector('button')
      remove.setAttribute('aria-label', `Remove ${file.name}`)
      remove.onclick = () => { picked = picked.filter((x) => x !== item); li.remove(); input.focus() }
      picked.push(item)
      list.append(li)
    }
    tell(`${picked.length} file${picked.length === 1 ? '' : 's'} added`)
  }
  input.addEventListener('change', () => { add([...input.files]); input.value = '' })
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over') })
  zone.addEventListener('dragleave', () => zone.classList.remove('over'))
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); add([...e.dataTransfer.files]) })
  form.addEventListener('paste', (e) => { if (e.clipboardData.files.length) { e.preventDefault(); add([...e.clipboardData.files]) } })

  let made = null // kept, so trying again never creates the task twice
  form.addEventListener('submit', async (e) => {
    if (!picked.length && !made) return // nothing to upload, so the browser sends the form as usual
    e.preventDefault()
    if (button.disabled) return
    const label = button.innerHTML
    button.disabled = true
    button.textContent = 'Creating'
    error.hidden = true
    busy++
    let left = null
    try {
      made ??= await api(form.action, { method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams(new FormData(form)) })
      form.classList.add('sending')
      button.textContent = 'Uploading'
      for (const x of picked) {
        if (x.done) continue
        const status = x.li.querySelector('.muted')
        try {
          await upload({ deliverable: made.deliverable, task: made.task, category: 'working' }, x.file, x.job, (f) => {
            x.li.querySelector('i').style.transform = `scaleX(${f})`
            status.textContent = f < 1 ? `${Math.floor(f * 100)}%` : 'Finishing'
          })
          x.done = true
          status.textContent = 'Done'
        } catch (err) {
          left = err
          status.textContent = err.message
        }
      }
    } catch (err) {
      left = err
    }
    busy--
    if (!left) return location.assign(made.url)
    button.disabled = false
    error.hidden = false
    if (made) {
      error.innerHTML = 'The task is saved, but some files did not upload. Try again, or <a>open the task</a> and add them there.'
      error.querySelector('a').href = made.url
      button.textContent = 'Try the files again'
    } else {
      error.textContent = left.message
      button.innerHTML = label
    }
    error.scrollIntoView({ block: 'center' })
  })

  const date = form.querySelector('#due_on')
  const days = [...form.querySelectorAll('[data-date]')]
  const mark = () => { for (const b of days) b.setAttribute('aria-pressed', String(b.dataset.date === date.value)) }
  for (const b of days) b.onclick = () => { date.value = date.value === b.dataset.date ? '' : b.dataset.date; mark() }
  date.addEventListener('input', mark)
  mark()
}

// ---------- Filters apply as soon as you pick one ----------
for (const form of document.querySelectorAll('[data-auto]')) form.addEventListener('change', () => form.requestSubmit())

// ---------- Search a list that is already on the page ----------
for (const box of document.querySelectorAll('[data-filter]')) {
  const rows = [...document.getElementById(box.dataset.filter).children]
  box.addEventListener('input', () => {
    const q = box.value.trim().toLowerCase()
    for (const r of rows) r.hidden = !r.textContent.toLowerCase().includes(q)
    tell(`${rows.filter((r) => !r.hidden).length} shown`)
  })
}

// ---------- Steps: Enter adds one, and a pasted list adds them all ----------
for (const box of document.querySelectorAll('[data-enter]')) {
  const send = () => { if (box.value.trim()) box.form.requestSubmit() }
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send() } })
  box.addEventListener('input', () => { if (box.value.trim().includes('\n')) send() })
  // Back from adding one, so the next can be typed straight away. The browser clears focus when it jumps to #steps, so this waits.
  if (new URLSearchParams(location.search).get('done') === 'task') {
    const focus = () => setTimeout(() => box.focus({ preventScroll: true }))
    if (document.readyState === 'complete') focus()
    else addEventListener('load', focus)
  }
}
for (const d of document.querySelectorAll('.steps-none')) d.addEventListener('toggle', () => { if (d.open) d.querySelector('textarea').focus() })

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
  if (e.defaultPrevented) return
  if (e.target.dataset.sent) return e.preventDefault()
  e.target.dataset.sent = '1'
})
addEventListener('pageshow', () => { for (const f of document.forms) delete f.dataset.sent })
