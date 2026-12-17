import {
  BarChart3,
  Radio,
  Search,
  BrainCircuit,
  Braces,
  FileText,
  Globe,
  History,
  Image,
  Info,
  LayoutDashboard,
  Link2,
  Map,
  PenLine,
  Plug,
  Settings,
  Shuffle,
  type LucideIcon,
} from 'lucide-react'
import type { MessageKey } from '@/i18n/messages'

/**
 * The section registry. `available` is the single place that decides whether a section is a
 * working screen or an explicitly unavailable one. A section is available only when this
 * dashboard reads it from a live product endpoint — see `endpoint`.
 */
export type NavGroupId = 'overview' | 'content' | 'workspace' | 'notAvailable'

export type NavSection = {
  id: string
  labelKey: MessageKey
  icon: LucideIcon
  group: NavGroupId
  /** route path inside the SPA, only for available sections */
  to?: string
  available: boolean
  /** the real data source, shown verbatim on the About screen */
  endpoint: string
}

export const navGroups: { id: NavGroupId; labelKey: MessageKey }[] = [
  { id: 'overview', labelKey: 'nav.overview' },
  { id: 'content', labelKey: 'nav.content' },
  { id: 'workspace', labelKey: 'nav.workspace' },
  { id: 'notAvailable', labelKey: 'nav.notAvailable' },
]

export const navSections: NavSection[] = [
  {
    id: 'dashboard',
    labelKey: 'nav.dashboard',
    icon: LayoutDashboard,
    group: 'overview',
    to: '/',
    available: true,
    endpoint: 'GET /api/admin/sites',
  },
  {
    id: 'websites',
    labelKey: 'nav.websites',
    icon: Globe,
    group: 'content',
    to: '/websites',
    available: true,
    endpoint: 'GET /api/admin/sites · GET /api/admin/sites/:id',
  },
  {
    id: 'pages',
    labelKey: 'nav.pages',
    icon: FileText,
    group: 'content',
    to: '/pages',
    available: true,
    endpoint: 'GET /api/v1/websites/:id/pages · GET /api/v1/websites/:id/pages/:pid',
  },
  {
    id: 'editor',
    labelKey: 'nav.editor',
    icon: PenLine,
    group: 'content',
    to: '/editor',
    available: true,
    endpoint: '/editor (standalone product editor, PUT /api/v1/websites/:id/pages/:pid)',
  },
  {
    id: 'revisions',
    labelKey: 'nav.revisions',
    icon: History,
    group: 'workspace',
    to: '/revisions',
    available: true,
    endpoint: 'GET /api/admin/sites/:id · GET /api/v1/websites/:id/pages/:pid/revisions',
  },
  {
    id: 'integrations',
    labelKey: 'nav.integrations',
    icon: Plug,
    group: 'workspace',
    to: '/integrations',
    available: true,
    endpoint: 'GET /api/v1/github/installations · /robots.txt · /sitemap.xml',
  },
  {
    id: 'settings',
    labelKey: 'nav.settings',
    icon: Settings,
    group: 'workspace',
    to: '/settings',
    available: true,
    endpoint: 'GET /api/v1/websites/:id/settings',
  },
  {
    id: 'about',
    labelKey: 'nav.about',
    icon: Info,
    group: 'workspace',
    to: '/about',
    available: true,
    endpoint: 'GET /api/v1/health',
  },
  {
    id: 'content-intelligence',
    labelKey: 'nav.contentIntelligence',
    icon: BrainCircuit,
    group: 'content',
    to: '/content',
    available: true,
    endpoint: 'GET /api/v1/websites/:id/content-intel',
  },
  {
    id: 'links',
    labelKey: 'nav.links',
    icon: Link2,
    group: 'content',
    to: '/links',
    available: true,
    endpoint: 'GET /api/v1/websites/:id/links',
  },
  {
    id: 'redirects',
    labelKey: 'nav.redirects',
    icon: Shuffle,
    group: 'content',
    to: '/redirects',
    available: true,
    endpoint: 'GET /api/v1/redirects (501 stub) · GET /api/v1/websites/:id/links',
  },
  {
    id: 'schema',
    labelKey: 'nav.schema',
    icon: Braces,
    group: 'content',
    to: '/schema',
    available: true,
    endpoint: 'GET /api/v1/websites/:id/technical',
  },
  {
    id: 'sitemaps',
    labelKey: 'nav.sitemaps',
    icon: Map,
    group: 'content',
    to: '/sitemaps',
    available: true,
    endpoint: 'GET /sitemap.xml · /robots.txt',
  },
  {
    id: 'reports',
    labelKey: 'nav.reports',
    icon: BarChart3,
    group: 'workspace',
    to: '/reports',
    available: true,
    endpoint: 'GET /api/v1/integrations/opportunities',
  },
  {
    id: 'google',
    labelKey: 'nav.google',
    icon: Search,
    group: 'workspace',
    to: '/google',
    available: true,
    endpoint: 'GET /api/v1/integrations/status',
  },
  {
    id: 'github',
    labelKey: 'nav.github',
    icon: Plug,
    group: 'workspace',
    to: '/github',
    available: true,
    endpoint: 'GET /api/v1/github/installations',
  },
  {
    id: 'indexnow',
    labelKey: 'nav.indexnow',
    icon: Radio,
    group: 'workspace',
    to: '/indexnow',
    available: true,
    endpoint: 'GET /api/v1/integrations/status',
  },
  {
    id: 'audit',
    labelKey: 'nav.audit',
    icon: BarChart3,
    group: 'content',
    to: '/audit',
    available: true,
    endpoint: 'GET /api/v1/websites/:id/technical · /api/admin/sites',
  },
  {
    id: 'images',
    labelKey: 'nav.images',
    icon: Image,
    group: 'content',
    to: '/images',
    available: true,
    endpoint: 'GET /api/v1/images/audit',
  },
]

export const sectionsByGroup = (group: NavGroupId) => navSections.filter((s) => s.group === group)
