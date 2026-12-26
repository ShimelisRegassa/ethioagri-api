export type RoleName =
  | 'FARMER'
  | 'BUYER'
  | 'INPUT_SUPPLIER'
  | 'SUPPLIER'
  | 'COOPERATIVE_MANAGER'
  | 'TRANSPORT_PROVIDER'
  | 'WAREHOUSE_PROVIDER'
  | 'MACHINERY_PROVIDER'
  | 'CONSULTANT'
  | 'EXPERT'
  | 'AGRICULTURAL_COORDINATOR'
  | 'USER_ADMIN'
  | 'CONSULTANT_ADMIN'
  | 'MARKETPLACE_ADMIN'
  | 'CONTENT_ADMIN'
  | 'FINANCE_ADMIN'
  | 'SUPPORT_ADMIN'
  | 'HR_ADMIN'
  | 'LOGISTICS_ADMIN'
  | 'TECH_ADMIN'
  | 'ADMIN'
  | 'SUPER_ADMIN';

export type SupportedLang = 'en' | 'om' | 'am';

export type BuyerCategory =
  | 'INDIVIDUAL'
  | 'RETAILER'
  | 'WHOLESALER'
  | 'PROCESSOR'
  | 'GRAIN_TRADER'
  | 'EXPORTER'
  | 'INSTITUTIONAL'
  | 'COOPERATIVE';

export interface AuthUser {
  id: string;
  fullName: string;
  username: string | null;
  email: string | null;
  phoneNumber: string | null;
  avatarUrl?: string | null;
  bio?: string;
  preferredLanguage: SupportedLang;
  accountStatus: string;
  isVerified: boolean;
  phoneVerified: boolean;
  verificationLevel: number;
  verificationStatus: string;
  mfaEnabled: boolean;
  activeRole: RoleName | null;
  assignedRegion?: string | null;
  departmentCode?: string | null;
  departmentName?: string | null;
  roles: RoleName[];
  permissions: string[];
}

export function expandRoleAliases(roles: RoleName[]): Set<RoleName> {
  const set = new Set<RoleName>(roles);
  if (set.has('SUPER_ADMIN')) set.add('ADMIN');
  if (set.has('ADMIN')) set.add('SUPER_ADMIN');
  if (set.has('INPUT_SUPPLIER')) set.add('SUPPLIER');
  if (set.has('SUPPLIER')) set.add('INPUT_SUPPLIER');
  if (set.has('CONSULTANT')) set.add('EXPERT');
  if (set.has('EXPERT')) set.add('CONSULTANT');
  return set;
}

export function getActiveEffectiveRoles(user: Pick<AuthUser, 'activeRole' | 'roles'>): Set<RoleName> {
  const base: RoleName[] = user.activeRole ? [user.activeRole] : user.roles;
  return expandRoleAliases(base);
}

export function hasEffectiveRole(user: Pick<AuthUser, 'activeRole' | 'roles'>, ...allowed: RoleName[]): boolean {
  const effective = getActiveEffectiveRoles(user);
  return allowed.some((r) => effective.has(r));
}

export function isSuperAdminUser(user: Pick<AuthUser, 'activeRole' | 'roles'>): boolean {
  return hasEffectiveRole(user, 'SUPER_ADMIN', 'ADMIN');
}

// Section 4.1: Only public account categories may self-register
export const PUBLIC_REGISTER_ROLES: RoleName[] = [
  'FARMER',
  'BUYER',
  'INPUT_SUPPLIER',
  'COOPERATIVE_MANAGER',
  'TRANSPORT_PROVIDER',
  'WAREHOUSE_PROVIDER',
  'MACHINERY_PROVIDER',
];

export const STAFF_ROLES: RoleName[] = [
  'CONSULTANT',
  'EXPERT',
  'AGRICULTURAL_COORDINATOR',
  'USER_ADMIN',
  'CONSULTANT_ADMIN',
  'MARKETPLACE_ADMIN',
  'CONTENT_ADMIN',
  'FINANCE_ADMIN',
  'SUPPORT_ADMIN',
  'HR_ADMIN',
  'LOGISTICS_ADMIN',
  'TECH_ADMIN',
  'ADMIN',
  'SUPER_ADMIN',
];

export const ADMIN_ROLES: RoleName[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'USER_ADMIN',
  'CONSULTANT_ADMIN',
  'MARKETPLACE_ADMIN',
  'CONTENT_ADMIN',
  'FINANCE_ADMIN',
  'SUPPORT_ADMIN',
  'HR_ADMIN',
  'LOGISTICS_ADMIN',
  'TECH_ADMIN',
  'AGRICULTURAL_COORDINATOR',
];
