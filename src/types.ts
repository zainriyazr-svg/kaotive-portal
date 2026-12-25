export type Env = {
  DB: D1Database
  FILES: R2Bucket
  /** Where the team works, e.g. https://studio.kaotive.com */
  STUDIO_URL: string
  /** Where clients work, e.g. https://portal.kaotive.com */
  PORTAL_URL: string
  EMAIL_FROM: string
  EMAIL_PROVIDER: 'log' | 'resend'
  RESEND_API_KEY?: string
  /** "true" only on the preview deploy: shows login codes on screen for @example.com demo accounts. */
  PREVIEW_CODES?: string
}

export type Role = 'owner' | 'team' | 'reviewer' | 'freelancer' | 'client'

export type User = {
  id: string
  email: string
  name: string
  role: Role
  client_id: string | null
}

export type AppEnv = { Bindings: Env; Variables: { user: User | null } }

export type Stage = 'todo' | 'in_progress' | 'internal_review' | 'client_review' | 'approved' | 'delivered'

export type Deliverable = {
  id: string
  project_id: string
  title: string
  type: string
  brief: string | null
  stage: Stage
  hold: 'blocked' | 'on_hold' | null
  hold_reason: string | null
  cancelled_at: number | null
  cancel_reason: string | null
  assignee_id: string | null
  external_name: string | null
  due_on: string | null
  current_version_id: string | null
  created_by: string | null
  created_at: number
  updated_at: number
  delivered_at: number | null
  // joined
  /** Empty for a task that stands alone. */
  project_name: string | null
  client_id: string
  client_name: string
  client_phone: string | null
  review_required: number
  assignee_name: string | null
  sent_at: number | null
  /** 1 while the owner holds this project's final files. */
  release_hold: number
  /** Final files uploaded, and files of any kind the client can download. */
  finals: number
  released: number
  tasks_total: number
  tasks_done: number
  /** Comma-separated ids of everyone with a task on this deliverable. */
  task_people: string | null
}

export type Task = {
  id: string
  deliverable_id: string | null
  title: string
  note: string | null
  assignee_id: string | null
  external_name: string | null
  due_on: string | null
  done_at: number | null
  created_at: number
  // joined, empty for a studio task
  assignee_name: string | null
  deliverable_title: string | null
  client_name: string | null
  hold: Deliverable['hold']
  cancelled_at: number | null
}

export type Version = {
  id: string
  deliverable_id: string
  number: number
  caption: string | null
  link_url: string | null
  created_by: string | null
  created_at: number
  submitted_at: number | null
  published_at: number | null
  published_by: string | null
}

export type FileRow = {
  id: string
  /** Every file belongs to a deliverable, or to a studio task that has none. */
  deliverable_id: string | null
  task_id: string | null
  version_id: string | null
  category: 'review' | 'working' | 'final'
  name: string
  mime: string
  size: number
  storage_key: string
  upload_id: string | null
  status: 'uploading' | 'ready'
  uploaded_by: string | null
  created_at: number
  released_at: number | null
}

export type Comment = {
  id: string
  version_id: string | null
  visibility: 'internal' | 'client'
  author_id: string | null
  author_name: string
  body: string
  created_at: number
  // Set when the comment points at something on a file. See src/marks.ts.
  file_id: string | null
  at_ms: number | null
  x: number | null
  y: number | null
  drawing: string | null
  /** 1 when the client wrote it, 0 when we did. */
  by_client: number
}

export type Decision = {
  id: string
  version_id: string
  decision: 'approved' | 'changes' | 'exempt'
  source: 'portal' | 'link' | 'external' | 'studio'
  by_name: string
  note: string | null
  channel: string | null
  evidence: string | null
  decided_on: string | null
  recorded_by: string | null
  created_at: number
}
