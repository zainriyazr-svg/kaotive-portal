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
