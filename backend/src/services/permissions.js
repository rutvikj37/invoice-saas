/**
 * Role-based access control for company workspaces.
 * Shared by the API (enforcement) and returned to the client (UI gating).
 */
export const PERMISSIONS = [
  'settings.manage',
  'team.manage',
  'billing.manage',
  'reports.view',
  'sales.write',
  'sales.cancel',
  'sales.approve',
  'purchases.write',
  'payments.write',
  'expenses.write',
  'items.write',
  'parties.write',
  'recurring.manage',
  'records.delete',
];

export const ROLE_PERMISSIONS = {
  OWNER: [...PERMISSIONS],
  ADMIN: PERMISSIONS.filter((p) => p !== 'billing.manage'),
  // Runs their own branches: everything except company settings, team and subscription.
  BRANCH_MANAGER: PERMISSIONS.filter((p) => !['settings.manage', 'team.manage', 'billing.manage'].includes(p)),
  ACCOUNTANT: [
    'reports.view',
    'sales.write',
    'sales.cancel',
    'purchases.write',
    'payments.write',
    'expenses.write',
    'items.write',
    'parties.write',
    'recurring.manage',
  ],
  STAFF: ['sales.write', 'parties.write', 'expenses.write'],
};

export const ROLE_LABELS = {
  OWNER: 'Owner — full access including subscription',
  ADMIN: 'Admin — everything except subscription & billing',
  BRANCH_MANAGER: 'Branch manager — full control inside their branches; no company settings, team or subscription',
  ACCOUNTANT: 'Accountant — sales, purchases, payments, expenses & reports; no settings or team',
  STAFF: 'Staff — create sales documents, parties and expenses only',
};

export function effectiveRole(user, company) {
  if (!user || !company) return null;
  if (user.role === 'SUPER_ADMIN') return 'OWNER';
  if (Number(company.owner_user_id) === Number(user.id)) return 'OWNER';
  return ROLE_PERMISSIONS[company.company_role] ? company.company_role : 'STAFF';
}

export function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] || [];
}

export function hasPermission(role, perm) {
  return permissionsFor(role).includes(perm);
}
