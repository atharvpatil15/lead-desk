# Lead Desk incident investigations

These are local reproductions against the application code, not observations from production logs. Codex implemented and tested the changes and drafted this report at the candidate's request. The starting commit was `5f0bd3d`. Its four existing tests passed on Node v26.15.1.

## 1. Daily digest

**Reproduce.** Run `node --test test/digest.test.js`. The test sets the scheduler to 09:00 IST on January 1, 2026 and inserts leads on both sides of the two midnights enclosing December 31. The README's daily schedule means the preceding IST calendar day, including weekends.

**Observed cause.** The start timestamp had no offset and used the host timezone. The end included an explicit IST offset. On UTC, the lower bound was 05:30 IST, excluding the first five and a half hours. The original test returned only Late instead of Start and Late. Kolkata passed. This reproduced a loss just after midnight, not loss of the last millisecond before midnight.

**Change.** Compute both midnights in IST and compare UTC ISO strings using an inclusive start and exclusive end. The test checks exact lead membership and the outbox body.

**Verification.** Both host zones passed after the fix. `npm test` passed 6 of 6 tests.

## 2. Dashboard count

**Reproduce.** Run `node --test test/stats.test.js`. Two independent Express apps share one database. Submit through the first, pin the row to the final millisecond of the test day, and read both dashboards.

**Observed cause.** The first app returned 1 and the second returned 0. The count lived in each app closure and reset only on a submission. A newly started app could not see earlier writes in the count.

**Change.** Count stored leads in the current IST day on every stats request. Keep the existing application-wide count and response shape.

**Verification.** The two apps and a newly started app agreed. At midnight the count returned to zero without another write. `npm test` passed 7 of 7 tests.
