import type { Comment, Decision, Deliverable, FileRow, Stage, Version } from './types'
import { previewKind } from './storage'
import { addDays, fmtDay, fmtSize, fmtTime, STAGE_LABEL, STAGES, today } from './util'

export const HOLD_LABEL = { blocked: 'Blocked', on_hold: 'On hold' } as const

export const StagePill = (props: { d: Pick<Deliverable, 'stage' | 'hold' | 'cancelled_at'> }) => {
  const { d } = props
  if (d.cancelled_at) return <span class="pill cancelled">Cancelled</span>
  if (d.hold) return <span class={`pill ${d.hold}`}>{HOLD_LABEL[d.hold]}</span>
  return <span class={`pill ${d.stage}`}>{STAGE_LABEL[d.stage]}</span>
}

export const StageBar = (props: { stage: Stage }) => {
  const at = STAGES.findIndex((s) => s.id === props.stage)
  return (
    <div>
      <ol class="stages" aria-label="Progress">
        {STAGES.map((s, i) => (
          <li class={i < at || props.stage === 'delivered' ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>{s.label}</li>
        ))}
      </ol>
      <p class="stage-now small soft" style="margin-top:10px" aria-hidden="true">{STAGE_LABEL[props.stage]}</p>
    </div>
  )
}

export const Due = (props: { d: Pick<Deliverable, 'due_on' | 'stage' | 'cancelled_at'> }) => {
  const { due_on, stage, cancelled_at } = props.d
  if (!due_on) return <span class="muted small">No date</span>
  const open = !cancelled_at && stage !== 'approved' && stage !== 'delivered'
  const t = today()
  const late = open && due_on < t
  const soon = open && !late && due_on <= addDays(t, 2)
  return (
    <span class={`small nums ${late ? 'late' : soon ? 'soon' : 'muted'}`}>
      {late ? 'Overdue, ' : due_on === t ? 'Today, ' : ''}{fmtDay(due_on)}
    </span>
  )
}

/** Files shown the way a client should see them. `href` decides which route serves them. */
export const Media = (props: { files: FileRow[]; href: (f: FileRow) => string }) => {
  const { files, href } = props
  if (files.length === 0) return null
  return (
    <div class={`media ${files.length > 1 ? 'many' : ''}`}>
      {files.map((f) => {
        const kind = previewKind(f.mime)
        const url = href(f)
        return (
          <figure class={kind === 'image' ? '' : 'wide'}>
            {kind === 'image' && <a href={url} target="_blank" rel="noopener"><img src={url} alt={f.name} loading="lazy" /></a>}
            {kind === 'video' && <video src={url} controls playsinline preload="metadata"></video>}
            {kind === 'audio' && <audio src={url} controls preload="metadata"></audio>}
            {kind === 'pdf' && <iframe src={url} title={f.name} loading="lazy"></iframe>}
            <figcaption>
              <span>{f.name}</span>
              {kind === 'image' || kind === 'video' ? <span class="nums">{fmtSize(f.size)}</span> : <a href={url} target="_blank" rel="noopener">Open</a>}
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}

export const VersionBody = (props: { v: Version; files: FileRow[]; href: (f: FileRow) => string }) => (
  <div class="stack">
    <Media files={props.files} href={props.href} />
    {props.v.link_url && (
      <a class="btn ghost" style="align-self:flex-start" href={props.v.link_url} target="_blank" rel="noopener noreferrer">Open the live link</a>
    )}
    {props.v.caption && (
      <div class="caption"><p class="eyebrow" style="margin-bottom:6px">Caption</p><p class="pre">{props.v.caption}</p></div>
    )}
  </div>
)

const DECISION_LABEL = { approved: 'approved', changes: 'asked for changes to', exempt: 'marked approval not required for' } as const

/** Comments and decisions in one timeline. */
export const Thread = (props: { comments: Comment[]; decisions?: Decision[]; label: (versionId: string | null) => string; empty: string; internal?: boolean }) => {
  const items = [
    ...props.comments.map((c) => ({ at: c.created_at, c, x: null })),
    ...(props.decisions ?? []).map((x) => ({ at: x.created_at, c: null, x })),
  ].sort((a, b) => a.at - b.at)
  if (items.length === 0) return <p class="muted small">{props.empty}</p>
  return (
    <ul class="thread">
      {items.map(({ c, x }) =>
        c ? (
          <li class="msg">
            <div class="by"><b>{c.author_name}</b><span class="muted">{props.label(c.version_id)} · {fmtTime(c.created_at)}</span></div>
            <p class="body pre">{c.body}</p>
          </li>
        ) : (
          <li class={`msg decision ${x!.decision}`}>
            <div class="by">
              <span><b>{x!.by_name}</b> {DECISION_LABEL[x!.decision]} <b>{props.label(x!.version_id)}</b></span>
              <span class="muted">
                {x!.source === 'external'
                  ? `on ${x!.channel}${x!.decided_on ? `, ${fmtDay(x!.decided_on)}` : ''} · recorded by ${x!.recorded_by}`
                  : fmtTime(x!.created_at)}
              </span>
            </div>
            {x!.note && <p class="body pre">{x!.note}</p>}
            {props.internal && x!.evidence && <p class="small muted pre">Evidence: {x!.evidence}</p>}
          </li>
        ),
      )}
    </ul>
  )
}
