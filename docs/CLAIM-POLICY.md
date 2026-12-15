# Claim transactional candidate — activation contract

The navigation, form and reports use the existing three Staff workbook tabs. Claim transactions are OFF by default. The optional environment value `TBH_CLAIM_POLICY=medical-annual-v1` is a proposed contract, not an existing verified AppSheet policy. Do not set it in production before HR/IT signs off and isolated UAT succeeds.

Proposed contract:
- One configured Medical type, Staff Benefits TRUE, blank Claim Period and Limit (annual entitlement, no additional per-claim cap). Other master configurations fail closed.
- Medical Certificate and Medical Expenses are Yes/No text values. This candidate supports positive expense claims only; certificate-only claims are not supported. A JPEG/PNG clinic receipt is required. No inferred AppSheet formulas.
- Staff Name and Process By store unique Staff.Key references; Last User Update stores authenticated email; approval values are Pending/Approved/Rejected. Verify AppSheet's actual Ref/Enum values before enabling.
- Exactly one matching year + staff + Medical entitlement with Permission Yes/Y/TRUE and numeric Total is required; no entitlement means no submission or approval. Pending and Approved reserve/consume the allowance; Rejected and Cancelled do not. The claim date determines year. No entitlement rows are generated or edited.
- HR or the direct Reporting To staff member can process pending web-originated claims, never their own. Historical rows are read only. Confirm Claim-specific approval policy.
- Clinic Image contains a private server receipt path, served by an authenticated scoped route; it is NOT an AppSheet/Google Drive compatible attachment path. Confirm storage interoperability, retention, and access policy before enabling. No medical images, remarks or amounts are written to the activity audit.
- Writes are serialized in one Web App process. This cannot serialize direct AppSheet or concurrent deployment instances. Require an exclusive Claim writer during activation or introduce a cross-system concurrency design; do not enable simultaneous AppSheet writes. SQL audit records intent/outcome, not a distributed Sheets transaction. No business write is replayed automatically.
- Gate UAT: actual AppSheet schema/formulas and attachment mapping, entitlements, authorized test staff, service account access, successful write/approval/reject, duplicate and balance checks, receipt denial, SQL audit, full existing regression suite, rollback. No live financial test data was created by this build.
