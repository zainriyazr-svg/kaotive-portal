export type Env = {
  DB: D1Database
  FILES: R2Bucket
  APP_NAME: string
  APP_URL: string
  EMAIL_FROM: string
  EMAIL_PROVIDER: 'log' | 'resend'
  RESEND_API_KEY?: string
  /** "true" only on the preview deploy: shows login codes on screen for @example.com demo accounts. */
  PREVIEW_CODES?: string
}

export type User = {
  id: string
  email: string
  name: string
  role: 'owner' | 'team' | 'client'
  client_id: string | null
}

export type AppEnv = { Bindings: Env; Variables: { user: User | null } }
