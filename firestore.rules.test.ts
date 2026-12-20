/**
 * Static security-contract checks for firestore.rules.
 *
 * These assertions guard critical rule invariants and the adversarial case matrix.
 * They are intentionally not described as Firebase Emulator authorization tests:
 * semantic allow/deny execution requires @firebase/rules-unit-testing and an emulator.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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

const rules = readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');
const contracts: Array<[string, RegExp]> = [
  ['deny all unmatched document paths', /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/],
  ['pin the admin UID to the authorized account', /request\.auth\.uid\s*==\s*'7FQlZKTEnKUhwy4xnqveyflAJx32'/],
  ['require the verified admin email claim', /request\.auth\.token\.email\.lower\(\)\s*==\s*'aribashbz@gmail\.com'/],
  ['limit post creation to the admin', /match \/posts\/\{postId\}[\s\S]*?allow create: if isAdmin\(\)/],
  ['limit post updates to the admin', /match \/posts\/\{postId\}[\s\S]*?allow update: if \(\s*isAdmin\(\)/],
  ['limit post deletion to the admin', /match \/posts\/\{postId\}[\s\S]*?allow delete: if isAdmin\(\)/],
  ['prevent draft reads by non-admin users', /allow get: if isValidSlug\(postId, 128\) && \(resource == null \|\| existing\(\)\.status == 'published' \|\| isAdmin\(\)\)/],
  ['disable admin profile collection listing', /match \/admins\/\{userId\}[\s\S]*?allow list: if false;/],
  ['restrict user profile reads to the owner', /match \/users\/\{userId\}[\s\S]*?allow get: if isValidId\(userId\) && isOwner\(userId\);/],
  ['restrict contact inquiry listing to the admin', /match \/contactInquiries\/\{inquiryId\}[\s\S]*?allow list: if isAdmin\(\);/],
];

for (const [label, pattern] of contracts) {
  assert.match(rules, pattern, `Firestore security contract failed: ${label}`);
}

assert.ok(DIRTY_DOZEN_CASES.length >= 12, 'Adversarial case matrix must retain at least 12 cases');
assert.ok(
  DIRTY_DOZEN_CASES.every((testCase) => testCase.expected === 'PERMISSION_DENIED'),
  'All current adversarial cases must expect denial',
);
assert.equal(
  new Set(DIRTY_DOZEN_CASES.map((testCase) => testCase.name)).size,
  DIRTY_DOZEN_CASES.length,
  'Adversarial case names must be unique',
);

console.log(`Firestore rules static checks passed: ${contracts.length} rule contracts and ${DIRTY_DOZEN_CASES.length} deny-case definitions.`);
