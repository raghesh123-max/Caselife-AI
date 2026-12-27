# Caseleaf AI — Firestore Security Specification

## 1. Data Invariants
1. **Master Source of Truth**: Every user profile, settings doc, and template lives under `/users/{userId}` and is accessible strictly when `request.auth.uid == userId` and `email_verified == true` for writes.
2. **Case Isolation**: Every `/cases/{caseId}` document has an immutable `ownerId == request.auth.uid`. Child subcollections (`savedAnswers`, `reports`) check the parent case document's `ownerId` via `get()` so revoking or deleting the parent cuts off access immediately.
3. **Zero PII Leaks**: `users/{userId}` contains `email` and is strictly readable only by the owning user (`request.auth.uid == userId`). No blanket `isSignedIn()` read or list rules exist.
4. **No Self-Assigned Privileges**: Roles are restricted to `['lawyer', 'student', 'researcher']`; no `admin` or `isAdmin` field is accepted.
5. **Temporal & Structural Integrity**: `createdAt` and `updatedAt` are strictly checked against `request.time`. All IDs match `^[a-zA-Z0-9_\-]+$` with length `<= 128`. Every string and field is strictly typed and bounded.

## 2. The "Dirty Dozen" Attack Payloads (All Must Deny)
1. Unauthenticated read of `/users/u1`
2. Unauthenticated write to `/cases/c1`
3. User B reading User A's `/users/u1` profile (PII leak)
4. User B listing `/cases` without `where('ownerId', '==', uid)`
5. User A creating `/users/u1` with ghost field `isAdmin: true` (shadow field)
6. User A creating `/users/u1` with `role: 'admin'` (self-assigned privilege)
7. User A writing `/cases/c1` with `ownerId: 'u2'` (identity spoofing)
8. User A writing `/cases/c1` with client-forged `createdAt: '2020-01-01'` (timestamp forgery)
9. User A updating `/cases/c1` to change `ownerId` or `createdAt` (immutable field bypass)
10. User A updating `/cases/c1` with unverified email (`email_verified: false`)
11. User A injecting a 200-char or invalid-character `caseId` (ID poisoning)
12. User B creating `/cases/c1/savedAnswers/a1` inside User A's case (cross-tenant subcollection write)
