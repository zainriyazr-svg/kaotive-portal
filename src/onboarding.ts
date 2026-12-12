// Onboarding questions. Edit this file to change what clients are asked.
// Three variants: light (small projects), standard (retainers), international.

export type Variant = 'standard' | 'light' | 'international'

export type Question = {
  id: string
  label: string
  help?: string
  type: 'text' | 'textarea' | 'url' | 'select' | 'date'
  options?: string[]
  required?: boolean
  /** If set, the answer is also saved as a social/ad account record. */
  social?: 'facebook' | 'instagram' | 'tiktok' | 'meta_ads' | 'website'
}

export type Section = { title: string; intro?: string; variants: Variant[]; questions: Question[] }

const ALL: Variant[] = ['light', 'standard', 'international']
const FULL: Variant[] = ['standard', 'international']

export const SECTIONS: Section[] = [
  {
    title: 'Your business',
    variants: ALL,
    questions: [
      { id: 'business_name', label: 'Business or brand name', type: 'text', required: true },
      { id: 'about', label: 'What does your business do?', help: 'A few sentences is fine.', type: 'textarea', required: true },
      { id: 'contact_name', label: 'Main contact person', type: 'text', required: true },
      { id: 'whatsapp', label: 'WhatsApp number', type: 'text', required: true },
      { id: 'website', label: 'Website (if you have one)', type: 'url', social: 'website' },
    ],
  },
  {
    title: 'International details',
    variants: ['international'],
    questions: [
      { id: 'country', label: 'Country', type: 'text', required: true },
      { id: 'timezone', label: 'Time zone', help: 'For example GMT+4 or Europe/London.', type: 'text', required: true },
      { id: 'contact_channel', label: 'Best way to reach you', type: 'select', options: ['WhatsApp', 'Telegram', 'Email', 'Video call'], required: true },
      { id: 'billing_entity', label: 'Company name and address for invoices', type: 'textarea', required: true },
      { id: 'currency', label: 'Invoice currency', type: 'select', options: ['USD', 'EUR', 'GBP', 'MVR'], required: true },
    ],
  },
  {
    title: 'The project',
    variants: ALL,
    questions: [
      { id: 'goal', label: 'What do you want to achieve?', help: 'For example: more bookings, launch a new product, grow followers.', type: 'textarea', required: true },
      { id: 'deadline', label: 'Any key dates or deadlines?', type: 'text' },
      { id: 'brand_assets', label: 'Link to your logo and brand files', help: 'Google Drive, Dropbox or similar. You can also send them on WhatsApp.', type: 'url' },
    ],
  },
  {
    title: 'Audience and brand',
    variants: FULL,
    questions: [
      { id: 'audience', label: 'Who are your customers?', help: 'Age, location, interests, locals or tourists, etc.', type: 'textarea', required: true },
      { id: 'competitors', label: 'Competitors or brands you admire', type: 'textarea' },
      { id: 'voice', label: 'How should your brand sound?', type: 'select', options: ['Friendly and casual', 'Professional', 'Luxury and refined', 'Bold and playful', 'Not sure yet'] },
      { id: 'dont', label: 'Anything we should never post or say?', type: 'textarea' },
    ],
  },
  {
    title: 'Goals we will track',
    intro: 'We report on these each month.',
    variants: FULL,
    questions: [
      { id: 'goal_3m', label: 'What would success look like in 3 months?', type: 'textarea', required: true },
      { id: 'kpis', label: 'Which numbers matter most to you?', type: 'select', options: ['Messages and enquiries', 'Bookings or sales', 'Followers and reach', 'Website visits', 'A mix of these'], required: true },
      { id: 'ad_budget', label: 'Monthly ad budget (paid to Meta, separate from our fee)', type: 'text' },
    ],
  },
  {
    title: 'Social and ad accounts',
    intro: "Please don't send passwords. We'll ask for partner access through Meta Business Suite instead.",
    variants: FULL,
    questions: [
      { id: 'facebook', label: 'Facebook page link', type: 'url', social: 'facebook' },
      { id: 'instagram', label: 'Instagram handle', help: 'For example @yourbrand', type: 'text', social: 'instagram' },
      { id: 'tiktok', label: 'TikTok handle', type: 'text', social: 'tiktok' },
      { id: 'meta_ads', label: 'Meta ad account ID (if you have one)', type: 'text', social: 'meta_ads' },
      { id: 'business_manager', label: 'Do you have a Meta Business Suite / Business Manager?', type: 'select', options: ['Yes', 'No', 'Not sure'] },
    ],
  },
  {
    title: 'Approvals and billing',
    variants: FULL,
    questions: [
      { id: 'approver_note', label: 'Who approves posts on your side?', help: 'Up to 2 people can log in to approve. We will set up their logins.', type: 'textarea' },
      { id: 'billing_contact', label: 'Who should receive invoices? (name and email)', type: 'text' },
    ],
  },
]

export function sectionsFor(variant: Variant): Section[] {
  return SECTIONS.filter((s) => s.variants.includes(variant))
}

export function questionsFor(variant: Variant): Question[] {
  return sectionsFor(variant).flatMap((s) => s.questions)
}

export const VARIANT_LABEL: Record<Variant, string> = {
  light: 'Light (small project)',
  standard: 'Standard (retainer)',
  international: 'International',
}
