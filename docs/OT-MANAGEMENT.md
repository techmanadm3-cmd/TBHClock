# OT Management V1

## Deployment gate
- Do not merge/deploy until the complete `npm test` suite passes on the existing validation runner.
- Confirm the candidate has the exact expected OT and OT_Image headers (verified against Staff workbook on 2026-12-14).
- Configure the VPS2 shared secret environment: `OT_DRIVE_CLIENT_ID`, `OT_DRIVE_CLIENT_SECRET`, `OT_DRIVE_REFRESH_TOKEN`. Use an authorized Google user with access to the existing OT_Image_Images My Drive folder and storage quota. A service-account Sheets token is not sufficient. Use the Google Drive scope appropriate to reading historical files and writing this folder. Keep all credentials out of GitHub and logs.
- The blue/green deployment gate runs ops/ot-drive-preflight.js inside the candidate container before ingress: it checks folder access, uploads and reads one synthetic PNG, verifies byte identity, and trashes only its own test file. Separately verify a matching relative path works in AppSheet. Do not test against an employee's live OT record.
- Existing folder: OT_Image_Images; new references use OT_Image_Images/<unique filename>. No public sharing or permanent VPS2 image storage.
- Validate a test OT application, Before approval, After images, After approval, rejection, own/manager/HR/IT permissions, preview denial of writes, duplicate submission retry and audit outcomes. Validate on mobile and desktop; confirm existing Clock and Leave regressions are absent.
- Cross-system Sheets and Drive operations are not atomic; deterministic image names and content checks support retries. A successful Drive upload with an unconfirmed Sheet append may leave an orphan; reconcile before deleting. Do not remove files on an unconfirmed write.
- Preserve AppSheet during transition; the process-local lock cannot serialize simultaneous AppSheet edits, so do not perform live competing approval writes during acceptance tests. A coordinated cutover or shared concurrency strategy is required before dual-writer production.
- Existing image references outside OT_Image_Images remain listed but may be unavailable; verify legacy folder locations separately.

## Scope and provisional decisions
Overtime follows Clock, OT Submission follows Today in Human Resource, OT Approval follows Clock Adjustment Approval and precedes Leave Approval. The approval screen has Before and After tabs. Applications allow today/future dates, 1–1440 estimated minutes, optional Before images, and require After image evidence for the second approval. Approval authority is direct Reporting To or HR; self-approval is forbidden. HR/IT/TOP may view company-wide records; managers may view direct reports. Historical hard-coded email exceptions and approval cutoff rules are not carried over pending confirmation. No payable OT policy, deduction processing or WhatsApp integration in V1. Actual OT is indicative from the existing attendance engine, with public holidays, incomplete shifts and unassigned schedules left blank.

## Rollback
Keep the currently validated main deployment intact until OT acceptance passes. If rollout fails, revert via the existing validated release mechanism. Do not delete OT sheets or Drive evidence.
