import type { Deliverable, FileRow, Task, User, Version } from './types'

// Every permission rule lives here, and every route checks it on the server.

/** Owner and team: can run all studio work. */
export const isStudio = (u: User | null) => u?.role === 'owner' || u?.role === 'team'
export const isInternal = (u: User | null) => !!u && u.role !== 'client'

const hasTask = (u: User, d: Deliverable) => !!d.task_people?.split(',').includes(u.id)

export function canView(u: User, d: Deliverable): boolean {
  if (isStudio(u) || u.role === 'reviewer') return true
  if (u.role === 'freelancer') return !d.cancelled_at && (d.assignee_id === u.id || hasTask(u, d))
  return u.client_id === d.client_id && !d.cancelled_at
}

/** Upload drafts and working files, and submit a version for internal review. */
export function canWork(u: User, d: Deliverable): boolean {
  if (d.cancelled_at) return false
  return isStudio(u) || (u.role === 'freelancer' && d.assignee_id === u.id)
}

/** Add working files. A freelancer with only a task here can do this, but not submit versions. */
export function canHelp(u: User, d: Deliverable): boolean {
  return canWork(u, d) || (u.role === 'freelancer' && !d.cancelled_at && hasTask(u, d))
}

/** Freelancers see only their own tasks. Reviewers don't see studio tasks (no deliverable). Clients see none. */
export function canSeeTask(u: User, t: Task): boolean {
  if (isStudio(u)) return true
  if (u.role === 'reviewer') return !!t.deliverable_id
  return u.role === 'freelancer' && t.assignee_id === u.id && !t.cancelled_at
}

export const canTickTask = (u: User, t: Task) => isStudio(u) || (u.role === 'freelancer' && canSeeTask(u, t))

export function canSeeFile(u: User, d: Deliverable, f: FileRow, v: Version | null): boolean {
  if (f.status !== 'ready' || !canView(u, d)) return false
  if (u.role === 'client') return !!f.released_at || (f.category === 'review' && !!v?.published_at)
  if (u.role === 'reviewer') return f.category !== 'working'
  return true
}

/** Files on a studio task follow the task: whoever can tick it off can see and add them. */
export const canSeeTaskFile = (u: User, t: Task, f: FileRow) => f.status === 'ready' && canTickTask(u, t)
export const canDeleteTaskFile = (u: User, t: Task, f: FileRow) => canTickTask(u, t) && (isStudio(u) || f.uploaded_by === u.id)

export function canDeleteFile(u: User, d: Deliverable, f: FileRow, v: Version | null): boolean {
  if (!(f.category === 'working' ? canHelp(u, d) : canWork(u, d)) || f.released_at) return false
  if (f.category === 'review' && v?.submitted_at) return false // submitted versions are locked
  return isStudio(u) || f.uploaded_by === u.id
}
