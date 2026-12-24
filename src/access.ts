import type { Deliverable, FileRow, User, Version } from './types'

// Every permission rule lives here, and every route checks it on the server.

/** Owner and team: can run all studio work. */
export const isStudio = (u: User | null) => u?.role === 'owner' || u?.role === 'team'
export const isInternal = (u: User | null) => !!u && u.role !== 'client'

export function canView(u: User, d: Deliverable): boolean {
  if (isStudio(u) || u.role === 'reviewer') return true
  if (u.role === 'freelancer') return d.assignee_id === u.id && !d.cancelled_at
  return u.client_id === d.client_id && !d.cancelled_at
}

/** Upload drafts and working files, and submit a version for internal review. */
export function canWork(u: User, d: Deliverable): boolean {
  if (d.cancelled_at) return false
  return isStudio(u) || (u.role === 'freelancer' && d.assignee_id === u.id)
}

export function canSeeFile(u: User, d: Deliverable, f: FileRow, v: Version | null): boolean {
  if (f.status !== 'ready' || !canView(u, d)) return false
  if (u.role === 'client') return !!f.released_at || (f.category === 'review' && !!v?.published_at)
  if (u.role === 'reviewer') return f.category !== 'working'
  return true
}

export function canDeleteFile(u: User, d: Deliverable, f: FileRow, v: Version | null): boolean {
  if (!canWork(u, d) || f.released_at) return false
  if (f.category === 'review' && v?.submitted_at) return false // submitted versions are locked
  return isStudio(u) || f.uploaded_by === u.id
}
