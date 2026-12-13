# Security Specification & Red-Team Payloads — PDFGO File Studio

## 1. Data Invariants
1. A `users/{userId}` document may only be created by its verified owner (`request.auth.uid == userId`) and **must** initialize with `tier == "standard"`, `billingCycle == "free"`, and `planStatus == "active"`.
2. Upgrading `tier` from `"standard"` to `"premium"` is strictly forbidden unless atomically paired (`existsAfter` + `getAfter`) with a valid paid `users/{userId}/invoices/{invoiceId}` document in the same batch write, or performed by a verified administrator.
3. PII (`email`) is strictly isolated under `users/{userId}/private/info` and readable only by `isOwner(userId)` or `isAdmin()`.
4. `users/{userId}/conversions/{convId}` and `users/{userId}/invoices/{invoiceId}` require the parent `users/{userId}` document to exist, bind `uid == request.auth.uid`, and enforce strict `resource.data.uid == request.auth.uid` on `list`.
5. All `createdAt` / `updatedAt` timestamps must equal `request.time`, and `createdAt` / `uid` are immutable after creation.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. Self-registration directly as `tier: "premium"` -> **PERMISSION_DENIED**
2. Updating `tier: "premium"` without an atomic `invoices/{invoiceId}` batch write -> **PERMISSION_DENIED**
3. Shadow-field injection on `users/{userId}` create (`isAdmin: true`) -> **PERMISSION_DENIED**
4. Shadow-field injection on `users/{userId}` update (`role: "admin"`) -> **PERMISSION_DENIED**
5. Unverified email spoofing admin email (`email_verified: false`) -> **PERMISSION_DENIED**
6. Cross-user `get` on `users/otherUid` or `users/otherUid/private/info` -> **PERMISSION_DENIED**
7. Blanket `list` query on `/users` or `/users/otherUid/conversions` -> **PERMISSION_DENIED**
8. Forging `uid` inside `conversions/{convId}` (`uid: "victimUid"`) -> **PERMISSION_DENIED**
9. Injecting a 2KB oversized string into `userId` or `toolSlug` -> **PERMISSION_DENIED**
10. Client-forged past/future timestamp (`createdAt: 2020-01-01T00:00:00Z`) -> **PERMISSION_DENIED**
11. Modifying an immutable `invoices/{invoiceId}` amount after creation -> **PERMISSION_DENIED**
12. Deleting an invoice or writing to `/admins/{myUid}` -> **PERMISSION_DENIED**
