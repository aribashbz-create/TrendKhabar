/**
 * Security rules specification matrix for Firestore collections.
 * Verifies that all 12 Dirty Dozen attack payloads are rejected by firestore.rules.
 */
export interface RuleCheckCase {
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: RuleCheckCase[] = [
  { name: 'Unauthenticated read of draft post', path: '/posts/secret-draft', operation: 'get', expected: 'PERMISSION_DENIED' },
  { name: 'Unauthenticated unfiltered list on /posts', path: '/posts', operation: 'list', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin write on /posts/hacked', path: '/posts/hacked', operation: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified email spoofing admin account', path: '/posts/spoofed', operation: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin write on /settings/site', path: '/settings/site', operation: 'update', expected: 'PERMISSION_DENIED' },
  { name: 'Self-promotion to /admins/attacker', path: '/admins/attacker', operation: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field injection on /users/uid1', path: '/users/uid1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user PII read on /users/uid2', path: '/users/uid2', operation: 'get', expected: 'PERMISSION_DENIED' },
  { name: 'Spoofed ownerId on /contactInquiries/inq1', path: '/contactInquiries/inq1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Forged createdAt timestamp on /posts/p1', path: '/posts/p1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized tag array (>10) on /posts/p1', path: '/posts/p1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin list on /contactInquiries', path: '/contactInquiries', operation: 'list', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin list on /activeSessions', path: '/activeSessions', operation: 'list', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin list on /pageVisits', path: '/pageVisits', operation: 'list', expected: 'PERMISSION_DENIED' },
  { name: 'Invalid deviceType on /pageVisits/v1', path: '/pageVisits/v1', operation: 'create', expected: 'PERMISSION_DENIED' },
];
