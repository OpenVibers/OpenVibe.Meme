-- phase: expand
-- A revision's author is the member's usr_ id. When that account is deleted (ADR-033) the revision stays in the
-- entry's moderated history and only the author is cleared, so the column takes NULL. Every writer still sets it.
ALTER TABLE meme_entry_revisions ALTER COLUMN author DROP NOT NULL;
