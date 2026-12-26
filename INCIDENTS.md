# Lead Desk incident investigations

These investigations used local reproductions on Node v26.15.1. Codex implemented and tested the changes and drafted this report at the candidate's request. The four existing tests passed at the starting commit `5f0bd3d`.

## 1. Daily digest

**Reproduce.** Run `node --test test/digest.test.js`. The test sets the scheduler to 09:00 IST on January 1, 2026 and inserts leads on both sides of the two midnights enclosing December 31. The README's daily schedule means the preceding IST calendar day, including weekends.

**Observed cause.** The start timestamp had no offset and used the host timezone. The end included an explicit IST offset. On UTC, the lower bound was 05:30 IST, excluding the first five and a half hours. The test against the original implementation returned only Late instead of Start and Late. Kolkata passed. The missing lead was at the start of the day. The last millisecond before the following midnight was included on both hosts.

**Change.** Compute both midnights in IST and compare UTC ISO strings using an inclusive start and exclusive end. The test checks exact lead membership and the outbox body.

**Verification.** Both host zones passed after the fix. `npm test` passed 6 of 6 tests.

## 2. Dashboard count

**Reproduce.** Run `node --test test/stats.test.js`. Two independent Express apps share one database. Submit through the first, pin the row to the final millisecond of the test day, and read both dashboards.

**Observed cause.** The first app returned 1 and the second returned 0. The count lived in each app closure and reset only on a submission. A newly started app could not see earlier writes in the count.

**Change.** Count stored leads in the current IST day on every stats request. Keep the existing application-wide count and response shape.

**Verification.** The two apps and a newly started app agreed. At midnight the count returned to zero without another write. `npm test` passed 7 of 7 tests.

## 3. Slow lead list

**Reproduce.** Run `node --test test/list.test.js`. The test counts SQL reads while an admin requests 300 leads, half assigned. It also checks the newest rows, owner names, unassigned leads and note counts.

**Observed cause.** The original endpoint executed 452 reads including authentication, the list, 150 owner lookups and 300 note counts. Each call to hosted SQLite incurs a round trip. `EXPLAIN QUERY PLAN` showed a temporary B-tree for sorting leads and a scan of notes for each count.

**Change.** Fetch the owner with a left join and count notes inside the same SQL statement. Migration 004 indexes lead timestamps and notes by lead and timestamp. The revised plan traversed the timestamp index, looked up owners by primary key and used the covering notes index. SQLite still does a local indexed lookup for each lead.

**Verification.** The same request executed two reads including authentication. `npm test` passed 8 of 8 tests. No production latency measurement was available.

## 4. Lead visibility

**Reproduce.** Run `node --test test/access.test.js`. Use two team managers, a sales member and an admin. Exercise list, direct detail, note creation and manual digest requests.

**Observed cause.** The sales manager saw IDs 1–4 instead of 1–3 because managers shared the admin predicate. Detail and note routes checked only sign-in and ID, so cross-team requests returned 200 and 201. The digest endpoint also returned all leads to a manager.

**Change.** Apply the same parameterized team and ownership rules to lists, detail reads and note writes. Hidden and absent IDs both return 404. Admins retain full access. Restrict manual digests to admins and return only date and count for the scheduled call. Keep the existing global dashboard total.

**Verification.** All four access tests failed before the change and passed afterward, including unassigned lead access, denied writes and scheduled delivery. `npm test` passed 12 of 12 tests and `npm run build` succeeded.

**Deployment boundary.** The demo trusts the user selected via `x-user-id`. This is not authentication. The existing scheduler has no user header, so a headerless request can still trigger delivery to the fixed recipient. Production must authenticate identities and restrict scheduler access at the deployment boundary.

## 5. Empty notes after the upgrade

**Reproduce.** Run `node --test test/notes.test.js`. Insert notes under schema 002, apply the original migration 003 and edit one note's content. Before the repair the API returned `[null, "Edited"]` instead of `["Original", "Edited"]`.

**Observed cause.** Migration 003 added a nullable column, then selected only rows where that new column was already non-null. Legacy text remained in `body`, while the route read only `content`. The sample seeder also populated only `body` after migrations.

**Change.** Migration 005 copies bodies only into null content. The detail endpoint falls back to the body for older writers and the seeder now populates both columns. Text missing from both fields would require a backup.

**Verification.** The local sample database initially had 399 null content values with nonempty bodies. After migration it had the same 399 rows and zero null content values. The upgrade test checks the stored repair, preservation of edited content, API writes and legacy writers. `npm test` passed 13 of 13 tests.

## 6. Repeated enquiries and thank-you emails

**Reproduce.** Run `node --test test/submissions.test.js`. Send three concurrent requests to two API instances with separate connections to one SQLite file, then retry once. Use the same form-generated submission ID for all four requests.

**Observed cause.** Four leads and four outbox records appeared. Each request awaited the mailer before inserting an unconstrained ID. Nothing prevented concurrent deliveries or sequential retries. The local sample data had no submission IDs, so the migration test also creates historical duplicates explicitly.

**Change.** Migration 006 keeps the lowest lead ID for each key, archives duplicate key associations in `duplicate_submission_keys`, clears only those extra keys and creates a unique index. No leads or notes are deleted. A synchronous transaction inserts the lead and queues one outbox record. Exact replays return 200 and the original ID. Reusing a key with different fields returns 409. The form disables Send during the request. Distinct keys and legacy requests without a key remain independent.

**Verification.** The four attempts now produce one lead and one email record. Tests also cover malformed IDs, separate enquiries, a database with duplicate keys and an outbox failure followed by a successful retry. `npm test` passed 17 of 17 tests. `npm run build` succeeded.

**Scope.** Without a stable submission ID there is no reliable way to distinguish a retry from a new enquiry. The guarantee covers committed outbox records. The repository does not include an external email delivery worker.

## Final verification

- `npm test` passed all 17 tests under both the local timezone and UTC. The suite includes the four original tests and 13 regression cases.
- `npm run build` completed. Vite warned that it leaves the existing output directory intact because it lies outside the web root.
- `npm run seed` created 5 users and 400 leads in a fresh in-memory database. The local file database recorded migrations 001 through 006. SQLite reported `ok` for `integrity_check` and no violations for `foreign_key_check`.
- The original migrations and dependency files are unchanged. Run `npm run migrate` on an existing database before starting the updated application. Startup also applies pending migrations.

### Browser and API checks

Codex exercised the production build in headless Chrome with Playwright, two separate Node processes running in UTC and a temporary SQLite file. The file started with 400 seeded leads. Four boundary records and two form submissions brought the list to 406.

| Check | Observed result |
| --- | --- |
| Dashboard digest | The December 25, 2026 IST digest matched all 16 expected lead IDs. The email included both boundary leads inside the day and excluded both outside it. |
| Dashboard counter | Two submissions raised the count from 9 to 11. Both API processes returned 11 after one restarted. |
| List | All 406 rows matched the database for name, team, owner, note count and ordering. |
| Access | The two managers saw 270 Sales and 136 Accounts leads respectively. Both members saw exactly their permitted IDs. The admin saw all 406. Direct cross-team reads and note writes returned 404. |
| Notes | An existing note was visible. A new note and the updated count persisted after refreshing and reopening the lead. |
| Submissions | Repeated Send clicks allowed two separate enquiries from the same email address. In a separate check, 20 concurrent requests with one key across both servers produced one lead, one outbox entry and one counter increment. Reusing the key with changed text returned 409. |

The completed browser run recorded no page exceptions or failed UI API responses. The checks used local services and the SQLite outbox. They did not exercise hosted infrastructure or a live email provider.
