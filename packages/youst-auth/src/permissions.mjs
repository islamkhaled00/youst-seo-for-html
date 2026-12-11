/**
 * Central permission catalogue. Deny by default: a permission that is not in a
 * role's list is refused — there is no "admin bypass" hidden in the code.
 *
 * Roles are *scoped*: a membership row binds (userId, role, scope) where scope is
 * either {orgId} or {orgId, websiteId}. Platform Owner is the only cross-tenant
 * role, and every use of it is audited.
 */
export const PERMISSIONS = [
  'org.read', 'org.manage',
  'website.read', 'website.create', 'website.manage', 'website.delete',
  'user.read', 'user.invite', 'user.manage', 'role.manage',
  'metadata.read', 'metadata.edit', 'metadata.publish',
  'analysis.run', 'apply.run', 'revision.read', 'revision.rollback',
  'redirect.read', 'redirect.manage',
  'schema.read', 'schema.manage',
  'sitemap.read', 'sitemap.manage',
  'export.run', 'import.run',
  'apikey.read', 'apikey.manage',
  'report.read', 'audit.read', 'security.manage',
];

export const ROLES = {
  platform_owner: { label: 'Platform Owner', crossTenant: true, permissions: PERMISSIONS.slice() },

  website_admin: {
    label: 'Website Administrator',
    permissions: [
      'org.read', 'website.read', 'website.create', 'website.manage',
      'user.read', 'user.invite',
      'metadata.read', 'metadata.edit', 'metadata.publish',
      'analysis.run', 'apply.run', 'revision.read', 'revision.rollback',
      'redirect.read', 'redirect.manage', 'schema.read', 'schema.manage',
      'sitemap.read', 'sitemap.manage', 'export.run', 'import.run',
      'apikey.read', 'report.read', 'audit.read',
    ],
  },

  seo_manager: {
    label: 'SEO Manager',
    permissions: [
      'org.read', 'website.read', 'user.read',
      'metadata.read', 'metadata.edit', 'metadata.publish',
      'analysis.run', 'apply.run', 'revision.read', 'revision.rollback',
      'redirect.read', 'redirect.manage', 'schema.read', 'schema.manage',
      'sitemap.read', 'export.run', 'apikey.read', 'report.read', 'audit.read',
    ],
  },

  content_editor: {
    label: 'Content Editor',
    permissions: [
      'website.read', 'metadata.read', 'metadata.edit',
      'analysis.run', 'revision.read', 'redirect.read', 'schema.read', 'report.read',
    ],
  },

  seo_analyst: {
    label: 'SEO Analyst',
    permissions: [
      'website.read', 'metadata.read', 'analysis.run', 'revision.read',
      'redirect.read', 'schema.read', 'report.read', 'export.run',
    ],
  },

  viewer: { label: 'Read-only Viewer', permissions: ['website.read', 'metadata.read', 'revision.read', 'report.read'] },
};

/** True when `role` may perform `permission`. Unknown role or permission → false. */
export function can(role, permission) {
  const r = ROLES[role];
  if (!r) return false;
  if (!PERMISSIONS.includes(permission)) return false;
  return r.permissions.includes(permission);
}

/** Effective permissions for a set of {role, scope} memberships, optionally filtered to one website. */
export function permissionsFor(memberships, websiteId = null) {
  const set = new Set();
  for (const m of memberships || []) {
    if (websiteId && m.websiteId && m.websiteId !== websiteId) continue;
    if (websiteId && !m.websiteId && m.role !== 'platform_owner') continue;   // org-wide role counts for every site
    for (const p of (ROLES[m.role]?.permissions || [])) set.add(p);
  }
  return [...set].sort();
}

/** Decide access. Returns {ok, reason} — never throws for a normal denial. */
export function authorize({ memberships, websiteId, permission }) {
  if (!permission) return { ok: false, reason: 'no-permission-requested' };
  if (!memberships || !memberships.length) return { ok: false, reason: 'no-membership' };

  for (const m of memberships) {
    if (m.role === 'platform_owner' && can(m.role, permission)) return { ok: true, reason: 'platform-owner', crossTenant: true };
  }
  for (const m of memberships) {
    if (!can(m.role, permission)) continue;
    if (websiteId && m.websiteId && m.websiteId !== websiteId) continue;
    if (websiteId && !m.websiteId && !can(m.role, 'website.read')) continue;
    return { ok: true, reason: 'role:' + m.role, scope: m.websiteId ? 'website' : 'org' };
  }
  return { ok: false, reason: 'forbidden' };
}

export default { PERMISSIONS, ROLES, can, permissionsFor, authorize };
