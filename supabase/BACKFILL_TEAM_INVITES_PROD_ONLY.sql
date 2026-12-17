-- ============================================================================
-- Overture 2.0 — Team-invite BACKFILL (run on PROD ONLY, after migration 029)
-- ============================================================================
-- Queues the invite email for every guest show-team member who has an email,
-- was never invited, and sits on a non-archived show. Sent by the
-- send-reminders cron within ~15 minutes. Idempotent (dedupe_key).
-- DO NOT run on staging: QA rows there carry real people's addresses.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 6. Backfill: guests who were never told
-- ----------------------------------------------------------------------------
INSERT INTO guest_emails
  (to_email, to_name, subject, body, show_title, kind, link_url, dedupe_key)
SELECT
  lower(btrim(m.guest_email)),
  nullif(btrim(coalesce(m.guest_name, '')), ''),
  coalesce(o.name, 'A theatre') || ' added you to the production team for ' || s.title,
  coalesce(o.name, 'A theatre') || ' added you to the team for ' || s.title ||
    ' as ' || replace(coalesce(r.role_title, 'team member'), '_', ' ') ||
    ' on Overture — where the show''s auditions, casting, schedule and' ||
    ' announcements live. Use the button below to join: create a free account' ||
    ' (any email address is fine) or sign in, and you''ll be connected to the show.',
  s.title,
  'org_invite',
  '/join/team/' || m.id::text,
  'team_invite:' || m.id::text
FROM show_team_members m
JOIN shows s ON s.id = m.show_id
LEFT JOIN orgs o ON o.id = s.org_id
LEFT JOIN LATERAL (
  SELECT role_title FROM show_team_roles
  WHERE team_member_id = m.id ORDER BY sort_order NULLS LAST LIMIT 1
) r ON true
WHERE m.user_id IS NULL
  AND m.guest_email IS NOT NULL AND btrim(m.guest_email) <> ''
  AND m.invited_at IS NULL
  AND s.status <> 'archived'
ON CONFLICT (dedupe_key) DO NOTHING;

UPDATE show_team_members m
SET invited_at = now()
FROM shows s
WHERE s.id = m.show_id
  AND m.user_id IS NULL
  AND m.guest_email IS NOT NULL AND btrim(m.guest_email) <> ''
  AND m.invited_at IS NULL
  AND s.status <> 'archived';
