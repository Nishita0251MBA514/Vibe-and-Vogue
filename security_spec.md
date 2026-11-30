# Security Specification & Payload-First TDD (`security_spec.md`)

## 1. Data Invariants
1. **Identity Integrity**: Every `users/{userId}`, `loginEvents/{eventId}`, `assessments/{assessmentId}`, and `activityLogs/{logId}` write MUST have its `uid` / `ownerUid` and `email` strictly match `request.auth.uid` and `request.auth.token.email`, with `request.auth.token.email_verified == true`.
2. **No Self-Assigned Admin Privileges**: A non-bootstrapped user creating `/users/{userId}` or `/loginEvents/{eventId}` MUST have `role == 'Designer'`, and can never mutate their own `role`.
3. **PII Isolation**: Reading `/users/{userId}` or `/loginEvents/{eventId}` is strictly limited to the document owner (`request.auth.uid == uid`) or a verified Admin (`nishita.0251mba514@dgu.ac.in` with `email_verified == true`, or `/admins/{uid}`).
4. **Immutable Audit Logs**: `loginEvents` and `activityLogs` are append-only (`update` and `delete` are denied).
5. **Terminal State Protection**: Once an `assessments/{assessmentId}` document reaches `status == 'Paid'`, a Designer cannot modify it; only an Admin can adjust status or fee metrics.
6. **Temporal Integrity & Strict Keys**: `createdAt`, `loggedInAt`, and `updatedAt` MUST equal `request.time`. All creates enforce `hasAll(...) && hasOnly(...)` and all updates enforce `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read on `/users/{uid}`**: `auth = null` attempting `getDoc`.
2. **Self-Assigned Admin Escalation**: Regular user creating `/users/{uid}` with `role: 'Admin'`.
3. **Role Mutation on Update**: Existing Designer updating `/users/{uid}` to set `role: 'Admin'`.
4. **Shadow Field Injection on `/users/{uid}`**: Adding ghost key `isSuperUser: true` on create or update.
5. **Unverified Email Spoof**: Request with `auth.token.email = 'nishita.0251mba514@dgu.ac.in'` and `email_verified = false`.
6. **Cross-User PII Read**: Non-admin User A reading `/users/{userB}` or listing `/users`.
7. **Identity Spoofing on Assessment**: User A creating `/assessments/{id}` with `ownerUid: 'userB'`.
8. **Backdated Timestamp**: Creating `/loginEvents/{id}` with client-fabricated `loggedInAt` instead of `request.time`.
9. **ID Poisoning**: Creating `/assessments/{1500_char_junk_id}` exceeding 128 chars or containing invalid symbols.
10. **Array Overflow**: Creating `/assessments/{id}` with `needs` array containing 12 items (`> 4`) or non-string elements.
11. **Terminal State Bypass**: Designer updating `/assessments/{id}` after `status == 'Paid'`.
12. **Audit Log Tampering**: Any user attempting `update` or `delete` on `/loginEvents/{id}` or `/activityLogs/{id}`.
