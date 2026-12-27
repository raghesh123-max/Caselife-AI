import fs from 'fs';
import assert from 'node:assert';

/**
 * Static security specification checks for firestore.rules covering the Dirty Dozen invariants.
 * Run with: npx tsx firestore.rules.test.ts
 */
const rulesPath = fs.existsSync('firestore.rules') ? 'firestore.rules' : 'DRAFT_firestore.rules';
const rules = fs.readFileSync(rulesPath, 'utf8');

assert(rules.includes("rules_version = '2';"), 'Must use rules_version 2');
assert(rules.includes('match /{document=**} {') && rules.includes('allow read, write: if false;'), 'Global default deny required');
assert(rules.includes('request.auth.token.email_verified == true'), 'Must require email_verified for writes');
assert(rules.includes('function isValidId(id)'), 'Must harden path variables with isValidId');
assert(rules.includes("allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid"), 'Case list must enforce resource.data.ownerId');
assert(rules.includes("allow list: if false;"), 'Users PII list must be denied');
assert(rules.includes("hasOnly(['fullName', 'role', 'preferredLanguage', 'updatedAt'])"), 'User profile update must restrict affectedKeys');
assert(rules.includes("incoming().createdAt == request.time"), 'Must enforce server request.time on createdAt');
assert(rules.includes("incoming().updatedAt == request.time"), 'Must enforce server request.time on updatedAt');
assert(rules.includes('isCaseOwnerDoc(caseId)'), 'Subcollections must enforce parent case ownership');

console.log(`FIRESTORE_RULES_STATIC_CHECKS_PASSED (${rulesPath})`);
