-- Migration 003 left legacy bodies intact. Preserve any newer edits.
UPDATE notes SET content = body WHERE content IS NULL;
