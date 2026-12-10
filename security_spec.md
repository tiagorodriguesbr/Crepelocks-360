# Security Specification — Crepelocks 360

## 1. Data Invariants
1. Unauthenticated or unverified-email requests cannot read or write any document.
2. Disabled users (`active == false`) immediately lose all read and write access across every collection.
3. Only `socio`, `diretor`, the bootstrapped owner (`tiago.rodrigues2933@gmail.com`), or users with `fullAccessEnabled == true` may modify `/users`, `/user_invites`, `/stores`, or grant module permissions.
4. Self-registration on `/users/{uid}` is strictly locked to non-privileged defaults (`role == 'franqueado'`, `active == false`, `fullAccessEnabled == false`) unless matching a pre-authorized `user_invites` document or the bootstrapped owner email.
5. Non-admin users (`franqueado`, `gerente`, `operador`) may only access store-scoped documents (`invoices`, `monthly_sales`, `tasks`, `payments`, `inventory_items`) when their `modulePermissions[mod]` permits the operation AND their `allStores == true` or `storeId in allowedStoreIds`.
6. Audit logs (`/audit_logs`) are append-only (`update` and `delete` are permanently denied).

## 2. Dirty Dozen Attack Vectors Blocked
1. **Self-Privilege Escalation**: Creating `/users/{uid}` with `role: "socio"` or `fullAccessEnabled: true` as a non-bootstrapped user -> `PERMISSION_DENIED`.
2. **Shadow Role Update**: Updating own `/users/{uid}` to flip `active: true` or `fullAccessEnabled: true` -> `PERMISSION_DENIED`.
3. **Unverified Email Spoofing**: Sending auth token with `email == 'tiago.rodrigues2933@gmail.com'` and `email_verified: false` -> `PERMISSION_DENIED`.
4. **Disabled Account Replay**: User with `active: false` querying `/invoices` or `/products` -> `PERMISSION_DENIED`.
5. **Cross-Store Data Access**: Franchisee restricted to `['urca']` reading or writing an invoice with `storeId: 'botafogo'` -> `PERMISSION_DENIED`.
6. **Read-Only Module Write**: Franchisee with `invoices: 'view'` attempting to create or edit an invoice -> `PERMISSION_DENIED`.
7. **PII Scraping**: Non-admin attempting `list` on `/users` or `/user_invites` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Creating a document with a 500-character or slash-containing ID -> `PERMISSION_DENIED`.
9. **Oversized String Payload**: Creating an invoice or product with `notes` > 500 chars -> `PERMISSION_DENIED`.
10. **Shadow Field Injection**: Sending unknown fields like `isSuperAdmin: true` in `/stores` or `/invoices` -> `PERMISSION_DENIED`.
11. **Audit Log Tampering**: Attempting to update or delete `/audit_logs/{logId}` -> `PERMISSION_DENIED`.
12. **Client-Side Store Creation by Franchisee**: Non-admin attempting to create or delete `/stores/{storeId}` -> `PERMISSION_DENIED`.
