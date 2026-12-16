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

// Every role may delete records (records.delete); issued sales documents are cancelled instead.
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
    'records.delete',
  ],
  STAFF: ['sales.write', 'sales.cancel', 'parties.write', 'expenses.write', 'records.delete'],
};

export const ROLE_LABELS = {
  OWNER: 'Owner — full access including subscription',
  ADMIN: 'Admin — everything except subscription & billing',
  BRANCH_MANAGER: 'Branch manager — full control inside their branches; no company settings, team or subscription',
  ACCOUNTANT: 'Accountant — sales, purchases, payments, expenses & reports, and deleting records; no settings or team',
  STAFF: 'Staff — create and cancel sales documents, add parties and expenses, and delete records',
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
