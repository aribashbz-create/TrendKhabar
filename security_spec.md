# Firestore Security Specification

## 1. Data Invariants
1. **Default-Deny Baseline**: Every unaddressed Firestore path is denied for both reads and writes (`match /{document=**} { allow read, write: if false; }`).
2. **Bootstrapped Admin RBAC**: Admin access requires either a verified `admin@trendkhabar.com` account (`request.auth != null && request.auth.token.email_verified == true && request.auth.token.email.lower() == 'admin@trendkhabar.com'`) or the non-anonymous pinned Firebase Admin UID (`request.auth.uid == '2Fpplj9OOMf9cpp3gg37DxU5xpF2'`).
3. **Draft & Scheduled Post Isolation**: Public readers (`get` and `list`) on `/posts/{postId}` can ONLY read documents where `resource.data.status == 'published'`. Drafts and scheduled posts are readable/writable strictly by `isAdmin()`.
4. **Immutable Ownership & Timestamps**: `authorUid`, `ownerId`, `uid`, `slug`, and `createdAt` cannot change after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **PII & Private Data Isolation**: `/users/{userId}` and `/users/{userId}/bookmarks/{bookmarkId}` are strictly restricted to `request.auth.uid == userId`; `/contactInquiries/{inquiryId}` is readable/deletable strictly by `isAdmin()` (or readable by its creator `ownerId == request.auth.uid`); `/media/{mediaId}`, `/activeSessions/{sessionId}`, and `/pageVisits/{visitId}` are readable/listable/deletable strictly by `isAdmin()`.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read of draft `/posts/secret-draft`**: `status != 'published' && !isAdmin()` -> DENIED.
2. **Unauthenticated `list` query on `/posts` without `status == 'published'`**: rejected by `existing().status == 'published' || isAdmin()` -> DENIED.
3. **Non-admin verified user trying to create/update `/posts/hacked`**: `!isAdmin()` -> DENIED.
4. **Unverified email claiming admin email (`email: 'admin@trendkhabar.com', email_verified: false`) from any non-pinned UID**: rejected by `isVerifiedUser()` -> DENIED.
5. **Non-admin write to `/settings/site`, `/categories/new`, `/tags/new`, or `/navigation/n1`**: `!isAdmin()` -> DENIED.
6. **Admin privilege escalation via `/admins/attackerUid` write by non-admin**: `!isAdmin()` -> DENIED.
7. **Shadow field injection (`role: 'superadmin'`) on `/users/uid1`, `/posts/p1`, or `/pageVisits/v1`**: rejected by `keys().hasOnly(...)` -> DENIED.
8. **Cross-user PII read on `/users/uid2` as `uid1`**: `request.auth.uid != userId` -> DENIED.
9. **Unauthenticated or spoofed `ownerId` create on `/contactInquiries/inq1`**: rejected by `isVerifiedUser() && incoming().ownerId == request.auth.uid` -> DENIED.
10. **Client-forged `createdAt != request.time` on `/posts/p1`, `/activeSessions/s1`, or `/pageVisits/v1`**: rejected by `== request.time` -> DENIED.
11. **Oversized post content (`> 100000` chars), tag list (`> 10` tags), or invalid `deviceType` on `/pageVisits/v1`**: rejected by `size()` / enum checks -> DENIED.
12. **Non-admin `get` or `list` query on `/contactInquiries`, `/media`, `/activeSessions`, or `/pageVisits`**: rejected by `isAdmin()` -> DENIED.
