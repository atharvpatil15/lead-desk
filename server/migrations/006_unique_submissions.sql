-- Keep the earliest lead for retries. Archive the other key associations
-- so existing leads, notes and their original identifiers remain recoverable.
CREATE TABLE duplicate_submission_keys (
  lead_id INTEGER PRIMARY KEY,
  submission_id TEXT NOT NULL
);

INSERT INTO duplicate_submission_keys (lead_id, submission_id)
SELECT id, submission_id FROM leads
WHERE submission_id IS NOT NULL
  AND id NOT IN (SELECT MIN(id) FROM leads GROUP BY submission_id);

UPDATE leads SET submission_id = NULL
WHERE id IN (SELECT lead_id FROM duplicate_submission_keys);

-- SQLite allows multiple NULLs for legacy clients without a submission ID.
CREATE UNIQUE INDEX leads_submission_id_idx ON leads(submission_id);
