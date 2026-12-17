# Full product walkthrough — staging, 2026-12-16/17

Tested as real users in the browser against staging (haptjelzekjdjerrditm),
same code as prod (`main`). Accounts: qa.* @overturestage.com. A brand-new
theatre (QA Walkthrough Playhouse) and show (QA Walkthrough Musical) were
created from scratch and taken from blank setup to a published cast list.

Legend: PASS = works as the end user expects · FIXED = broke, fixed this
session (commit noted) · FAIL = still broken · N/A = can't test on staging
(needs a real inbox / Google) — noted honestly.

## Theatre side (qa.maker.3 → owner of a new theatre)

| # | Flow | Result | Notes |
|---|------|--------|-------|
| 1 | Sign in, land on the right home | PASS | No theatre yet → Discover; after creating one → /org. |
| 2 | Start a theatre from the avatar menu (name, pronouns, role, theatre name/city/state) | PASS | Name prefilled from profile. Landed on "QA Walkthrough Playhouse is ready → Create Your First Show". |
| 3 | Instant show creation (title, type, author, audition dates, city prefilled) | PASS | Lands on the show's Setup checklist, 1/4 essentials. |
| 4 | Add roles (lead + ensemble) | PASS | Checklist advanced to 2/4. |
| 5 | Generate an audition day (6 blocks, 5 spots each) | PASS | 3/4 essentials. |
| 6 | Add team member with an existing account's email | PASS | Linked instantly, toast "they've been notified", in-app notification sent (migration 029). |
| 7 | Add team member with NO account (guest) + Copy link | PASS | Tested earlier tonight end to end (link claim, email-match auto-link, reuse rejected, inviter notified). |
| 8 | Open auditions (confirm dialog) | PASS | Public page + Copy link appear; show listed on Browse. |
| 9 | Auditions management: check in, shortlist, team note, send to callback (role picker) | PASS | Note: once shortlisted, the "Checked In" stat drops to 0 (status is single-valued). Cosmetic, not fixed. |
| 10 | Callback instructions + schedule callbacks (date/time/location) + Send Notifications | PASS | Actor got the notification and the My Shows card with instructions. |
| 11 | Casting board: cast from callback pool, Send Offers, Offers tracker | PASS | FIXED grammar "1 role still need" → "needs" (a1cbbbc). |
| 12 | Publish cast list → show moves to Cast, cast list page, Copy/Email/Print | PASS | |
| 13 | Show Hub as director: announcement (emailed, read receipts), rehearsal (Your next call + This week), volunteer need, public signup link | PASS | |
| 14 | Theatre hub /org: edit details (tagline, mission, founded), add space, invite member | PASS | |
| 15 | Chris Rule: team member sees "signing up isn't available" on the public page | PASS | |
| 15a | Archive show → Restore from Archive (confirm modal) | PASS | Status went cast → archived → cast (checked in the DB). |
| 15b | Shows command center "Coming up" timeline | **FIXED** | Went blank the moment a show was cast (cast shows were excluded entirely). Cast shows now contribute rehearsal start + opening night; auditions/callbacks are dropped for them. The test show has neither date set, so its timeline is legitimately empty. |
| 15c | Conflict Calendar page | PASS | Buckets, heat map, people list all reflect the actor's Jan 10–12 conflict. |
| 15d | Account settings page renders (email/password/email prefs/sign-out-everywhere/delete) | PASS | Rendered only; didn't change the QA account's email or delete it. |
| 15e | `/admin` as a non-admin | PASS | Shows "Page not found", as designed. |
| 15f | Mock mode (no .env) — landing, Discover, Shows | PASS | Zero console errors. |
| 15g | Production site console (overturestage.com/browse, signed out) | PASS | Clean. The dev-only 404s seen on staging don't appear on prod. |

## Actor side (qa.actor.60, a minor with a guardian on file)

| # | Flow | Result | Notes |
|---|------|--------|-------|
| 16 | Sign-up wall → sign in → returned to the audition page | PASS | |
| 17 | Audition signup modal: headshot nudge, slot, roles, conflict range, member question, referral, acknowledgment | PASS | Everything persisted (checked the row). |
| 18 | My Shows audition card, Notifications, Profile | PASS | |
| 19 | Callback notification → My Shows "Action Needed" → Accept | PASS | |
| 20 | Cast offer → guardian-bound agreements → Accept as Guardian → "Congratulations" → My Shows Cast + Show Hub | PASS | |
| 21 | Show Hub as cast member: next call, announcements, conflicts, people, resources, volunteers | PASS | |
| 21a | Profile edit modal (vocal range, special skills) saves and displays | PASS | |
| 21b | Hub "Send a note" to the director | PASS | Notification row landed in the director's inbox with subject + body, category messages (email rides the normal pipeline). The modal closes with no visible toast — cosmetic. |

## Public / anonymous

| # | Flow | Result | Notes |
|---|------|--------|-------|
| 22 | Public audition page signed out: slots, roles, gated contact, signup count teaser | PASS | |
| 23 | Public audition page for a show that is already CAST | **FIXED** | Still said "Auditions Open" with a live Sign Up button, and the signup would have gone through. Now badges Cast / Auditions Closed with an honest note, and the server-side signup refuses (a1cbbbc). |
| 24 | Browse / Discover / landing "Auditioning now" ranking | **FIXED** | Shows whose auditions ended 8 months ago ranked ABOVE a show auditioning this weekend; the landing strip was four stale shows. Shows whose audition window ended more than a day ago now drop out of open listings (unless they have an open supplemental call); suggested sort tiebreaks by soonest audition (a1cbbbc). Prod impact: its one open show (Clue, Jan 2027) is current and unaffected. |
| 25 | Public theatre page | **FIXED** | A just-cast show was listed under both Upcoming Season and Past Productions. Cast shows are "past" only once their closing date is behind us (a1cbbbc). |
| 26 | Public volunteer page: claim a spot as a guest (name + email), spot count drops, give-up link | PASS | |
| 27 | Landing page, /browse, SEO titles | PASS | |

## Prod incident, same day (2026-12-17 afternoon)

| # | Flow | Result | Notes |
|---|------|--------|-------|
| 28 | Already-cast show → add cast → "Review & send invitations" on a PHONE | **FIXED** | Reproduced at 375px: tapping the button dimmed the screen and showed nothing — the sheet was rendered below the viewport because the card it lives in keeps a transform after its entrance animation, which hijacks `position: fixed`. Modal now portals to document.body (fixes every modal in the app). Verified after the fix: sheet visible, 2 invitations sent, account holder notified in-app, guest row stamped invited. Commit on main. |

## Not testable on staging (honest gaps)

- Brand-new email signup → confirmation email → return to the invite / audition page. Staging requires email confirmation and I have no inbox. The code path is the same `next` round-trip verified for sign-in.
- Google sign-in (needs a real Google account in the pane).
- Reading the outbound email queue (`guest_emails`) — service-role only. Rows were stamped as sent-ready; Chris confirmed prod rows went `pending` → cron.

## Staging-only drift (not a prod issue)

- `audition_signups.open_to_ensemble` is missing on staging (migration 016 half-applied there). The app degrades (retries without the column), so the "open to ensemble" answer is silently dropped on staging only. Prod has the column. Fix: paste the one `ALTER TABLE` from 016 on staging.
