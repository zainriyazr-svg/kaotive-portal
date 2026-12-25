import type { Env } from './types'

// All file storage goes through here. Files are on Cloudflare R2 today; to move old
// or large files elsewhere later, branch on files.store in these functions.

/** R2 needs every part except the last to be the same size, and at least 5 MiB. */
export const PART_SIZE = 10 * 1024 * 1024
export const MAX_FILE = 2 * 1024 ** 3

// The type comes from the extension, never from the browser, so a file can't claim to be a web page.
const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
  svg: 'image/svg+xml', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', pdf: 'application/pdf', zip: 'application/zip',
}
export const mimeFor = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'

export type Preview = 'image' | 'video' | 'audio' | 'pdf' | null
export function previewKind(mime: string): Preview {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return mime === 'application/pdf' ? 'pdf' : null
}

export async function startUpload(env: Env, key: string, mime: string): Promise<string> {
  const up = await env.FILES.createMultipartUpload(key, { httpMetadata: { contentType: mime } })
  return up.uploadId
}

/** For small files that arrive in one piece. */
export async function putFile(env: Env, key: string, body: ArrayBuffer, mime: string) {
  await env.FILES.put(key, body, { httpMetadata: { contentType: mime } })
}

export async function putPart(env: Env, key: string, uploadId: string, part: number, body: ReadableStream): Promise<string> {
  return (await env.FILES.resumeMultipartUpload(key, uploadId).uploadPart(part, body)).etag
}

export async function finishUpload(env: Env, key: string, uploadId: string, parts: R2UploadedPart[]): Promise<number> {
  return (await env.FILES.resumeMultipartUpload(key, uploadId).complete(parts)).size
}

export async function removeFile(env: Env, key: string, uploadId?: string | null) {
  if (uploadId) await env.FILES.resumeMultipartUpload(key, uploadId).abort().catch(() => {})
  await env.FILES.delete(key)
}

function parseRange(header: string | undefined, size: number): { offset: number; length: number } | 'invalid' | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (!m[1] && !m[2])) return null
  let start: number
  let end = size - 1
  if (!m[1]) start = Math.max(0, size - Number(m[2]))
  else {
    start = Number(m[1])
    if (m[2]) end = Math.min(end, Number(m[2]))
  }
  if (start > end || start >= size) return 'invalid'
  return { offset: start, length: end - start + 1 }
}

/** Streams a file. Call only after the caller has been authorized. */
export async function serveFile(
  env: Env,
  f: { storage_key: string; name: string; mime: string; size: number },
  opts: { range?: string; download?: boolean },
): Promise<Response> {
  const range = parseRange(opts.range, f.size)
  if (range === 'invalid') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${f.size}` } })
  const obj = await env.FILES.get(f.storage_key, range ? { range } : undefined)
  if (!obj) return new Response('File not found', { status: 404 })

  const inline = !opts.download && previewKind(f.mime) !== null
  const ascii = f.name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  const headers = new Headers({
    'Content-Type': f.mime,
    'Content-Length': String(range ? range.length : f.size),
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase())}`,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  })
  // An SVG opened directly can carry scripts; this stops them running. (PDF viewers need the policy off.)
  if (f.mime !== 'application/pdf') headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
  if (range) headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${f.size}`)
  return new Response(obj.body, { status: range ? 206 : 200, headers })
}
