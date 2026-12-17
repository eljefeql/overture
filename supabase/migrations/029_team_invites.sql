-- ============================================================================
-- Overture 2.0 — Migration 029: Show-team invites (guests actually get one)
-- ============================================================================
-- Prod incident 2026-12-16: "the production team isn't getting the invites —
-- the cast did." Root cause: a show-team member added WITHOUT an existing
-- Overture account was stored as a guest (name + email) and NOTHING was ever
-- sent to them. There was no email path, no link, and no way for them to
-- claim the seat later. Cast members (024) and theatre members (020/028) had
-- invite paths; the production team never did.
--
-- This migration gives show-team guests the same bulletproof join as 028:
--
--   1. show_team_members gains invited_by / invited_at / claimed_at.
--   2. notify_team_member(member_id) — called right after a team add:
--        · linked account → in-app notification (emails via the webhook)
--        · guest w/ email → warm invite email via guest_emails, linking to
--          /join/team/<member id> (kind 'org_invite' so the ALREADY-DEPLOYED
--          send-reminders template renders a "Join on Overture" button —
--          no edge-function redeploy needed). Dedupe 'team_invite:<id>'.
--   3. get_team_invite(id) — anon-safe preview for the /join/team page.
--   4. accept_team_invite(id) — claims THIS seat for the signed-in user,
--      any email. Idempotent; merges if they're already on the team.
--   5. claim_team_memberships() — email-match auto-link at sign-in
--      (joins claim_org_invites / claim_cast_assignments in
--      claimPendingInvites).
--   6. Backfill: every guest team member with an email on a non-archived
--      show, never invited, gets their email queued now (≤15 min).
-- ============================================================================

ALTER TABLE public.show_team_members
  ADD COLUMN IF NOT EXISTS invited_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS invited_at timestamptz,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

-- ----------------------------------------------------------------------------
-- 2. notify_team_member
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_team_member(p_member_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_m record;
  v_show_title text;
  v_org_name text;
  v_role text;
  v_inviter text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_m FROM show_team_members WHERE id = p_member_id;
  IF v_m IS NULL THEN
    RETURN;
  END IF;
  IF NOT is_show_manager(v_m.show_id) THEN
    RAISE EXCEPTION 'Only the show team can send team invitations';
  END IF;

  SELECT s.title, o.name INTO v_show_title, v_org_name
    FROM shows s LEFT JOIN orgs o ON o.id = s.org_id
    WHERE s.id = v_m.show_id;
  SELECT role_title INTO v_role
    FROM show_team_roles WHERE team_member_id = v_m.id
    ORDER BY sort_order NULLS LAST LIMIT 1;
  SELECT display_name INTO v_inviter FROM profiles WHERE id = auth.uid();
  v_role := replace(coalesce(v_role, 'team member'), '_', ' ');

  IF v_m.user_id IS NOT NULL THEN
    INSERT INTO notifications (user_id, type, title, body, show_title, link_url)
    VALUES (
      v_m.user_id,
      'system',
      'You''ve joined a production team',
      coalesce(nullif(btrim(coalesce(v_inviter, '')), ''), 'Someone') ||
        ' added you to the team for ' || coalesce(v_show_title, 'a show') ||
        ' at ' || coalesce(v_org_name, 'the theatre') ||
        ' as ' || v_role || '.',
      v_show_title,
      '/shows/' || v_m.show_id::text || '/setup'
    );
  ELSIF v_m.guest_email IS NOT NULL AND btrim(v_m.guest_email) <> '' THEN
    INSERT INTO guest_emails
      (to_email, to_name, subject, body, show_title, kind, link_url, dedupe_key)
    VALUES (
      lower(btrim(v_m.guest_email)),
      nullif(btrim(coalesce(v_m.guest_name, '')), ''),
      coalesce(nullif(btrim(coalesce(v_inviter, '')), ''), 'Someone') ||
        ' added you to the production team for ' || coalesce(v_show_title, 'a show'),
      coalesce(nullif(btrim(coalesce(v_inviter, '')), ''), 'Someone') ||
        ' added you to the team for ' || coalesce(v_show_title, 'a show') ||
        ' at ' || coalesce(v_org_name, 'the theatre') ||
        ' as ' || v_role || ' on Overture — where the show''s auditions,' ||
        ' casting, schedule and announcements live. Use the button below to' ||
        ' join: create a free account (any email address is fine) or sign in,' ||
        ' and you''ll be connected to the show.',
      v_show_title,
      'org_invite',
      '/join/team/' || v_m.id::text,
      'team_invite:' || v_m.id::text
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  ELSE
    RETURN; -- display-only guest with no email: nothing to send
  END IF;

  UPDATE show_team_members
  SET invited_at = now(), invited_by = coalesce(invited_by, auth.uid())
  WHERE id = v_m.id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.notify_team_member(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. get_team_invite — anon-safe preview
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_team_invite(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_m record;
  v_show record;
  v_org_name text;
  v_role text;
  v_inviter text;
  v_viewer_email text;
  v_email text;
BEGIN
  SELECT * INTO v_m FROM show_team_members WHERE id = p_member_id;
  IF v_m IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT id, title, org_id INTO v_show FROM shows WHERE id = v_m.show_id;
  SELECT name INTO v_org_name FROM orgs WHERE id = v_show.org_id;
  SELECT role_title INTO v_role
    FROM show_team_roles WHERE team_member_id = v_m.id
    ORDER BY sort_order NULLS LAST LIMIT 1;
  SELECT display_name INTO v_inviter FROM profiles WHERE id = v_m.invited_by;

  v_viewer_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_email := lower(btrim(coalesce(v_m.guest_email, '')));

  RETURN jsonb_build_object(
    'id',             v_m.id,
    'showId',         v_show.id,
    'showTitle',      v_show.title,
    'orgName',        v_org_name,
    'role',           replace(coalesce(v_role, 'team member'), '_', ' '),
    'invitedName',    v_m.guest_name,
    'inviterName',    nullif(btrim(coalesce(v_inviter, '')), ''),
    'status',         CASE WHEN v_m.user_id IS NULL THEN 'pending' ELSE 'claimed' END,
    'emailHint',      CASE WHEN v_email = '' THEN NULL
                           ELSE left(split_part(v_email, '@', 1), 1) || '•••@' || split_part(v_email, '@', 2) END,
    'viewerMatches',  (v_viewer_email <> '' AND v_viewer_email = v_email),
    'viewerIsMember', (auth.uid() IS NOT NULL AND (
                         v_m.user_id = auth.uid() OR EXISTS (
                           SELECT 1 FROM show_team_members
                           WHERE show_id = v_m.show_id AND user_id = auth.uid())))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_team_invite(uuid) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. accept_team_invite — claim THIS seat, any email
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_team_invite(p_member_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_m record;
  v_existing uuid;
  v_name text;
  v_email text;
  v_show_title text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_m FROM show_team_members WHERE id = p_member_id FOR UPDATE;
  IF v_m IS NULL THEN
    RAISE EXCEPTION 'This invite link isn''t valid.';
  END IF;

  IF v_m.user_id = v_user THEN
    RETURN v_m.show_id;
  END IF;
  IF v_m.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'This invite link has already been used by someone else. Ask the show to add you again.';
  END IF;

  -- Already on this team under another row (e.g. added twice)? Keep the
  -- existing linked row, carry over the guest row's roles, drop the guest.
  SELECT id INTO v_existing FROM show_team_members
    WHERE show_id = v_m.show_id AND user_id = v_user;
  IF v_existing IS NOT NULL THEN
    UPDATE show_team_roles SET team_member_id = v_existing WHERE team_member_id = v_m.id;
    DELETE FROM show_team_members WHERE id = v_m.id;
    RETURN v_m.show_id;
  END IF;

  UPDATE show_team_members
  SET user_id = v_user, claimed_at = now()
  WHERE id = v_m.id;

  SELECT display_name, email INTO v_name, v_email FROM profiles WHERE id = v_user;
  SELECT title INTO v_show_title FROM shows WHERE id = v_m.show_id;
  IF v_m.invited_by IS NOT NULL AND v_m.invited_by <> v_user THEN
    INSERT INTO notifications (user_id, type, title, body, show_title, link_url)
    VALUES (
      v_m.invited_by,
      'system',
      'Team member joined',
      coalesce(nullif(v_name, ''), v_email, 'Someone') || ' joined the team for ' ||
        coalesce(v_show_title, 'your show') || '.',
      v_show_title,
      '/shows/' || v_m.show_id::text || '/setup'
    );
  END IF;

  RETURN v_m.show_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_team_invite(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. claim_team_memberships — email-match at sign-in
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_team_memberships()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_email text;
  v_auth_email text;
  v_m record;
  v_count integer := 0;
  v_existing uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT email INTO v_email FROM profiles WHERE id = v_user;
  v_auth_email := auth.jwt() ->> 'email';
  IF v_email IS NULL AND v_auth_email IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_m IN
    SELECT * FROM show_team_members
    WHERE user_id IS NULL
      AND guest_email IS NOT NULL
      AND (lower(btrim(guest_email)) = lower(coalesce(v_email, ''))
           OR lower(btrim(guest_email)) = lower(coalesce(v_auth_email, '')))
  LOOP
    SELECT id INTO v_existing FROM show_team_members
      WHERE show_id = v_m.show_id AND user_id = v_user;
    IF v_existing IS NOT NULL THEN
      UPDATE show_team_roles SET team_member_id = v_existing WHERE team_member_id = v_m.id;
      DELETE FROM show_team_members WHERE id = v_m.id;
    ELSE
      UPDATE show_team_members SET user_id = v_user, claimed_at = now() WHERE id = v_m.id;
    END IF;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_team_memberships() TO authenticated;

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
