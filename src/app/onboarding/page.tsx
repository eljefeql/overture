"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/features/auth/AuthContext";
import {
  claimPendingInvites,
  createActorProfile,
  createOrg,
  createOrgLeader,
  findSimilarOrgs,
  getMyOrgMemberships,
  getMyPendingInvites,
  getMyTeamSeats,
  type PendingOrgInvite,
} from "@/lib/api/client";
import {
  completeActorOnboarding,
  completeInvitedOnboarding,
  completeMakerOnboarding,
} from "@/lib/api/onboarding";
import { selectOrgForUser } from "@/features/auth/useOrg";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { track } from "@/lib/analytics";
import {
  Card,
  Button,
  Input,
  Textarea,
  SectionHeader,
  useToast,
} from "@/components/ui";
import { StepIndicator } from "@/components/ui/StepIndicator";
import { DanceStylesField } from "@/components/profile/DanceStylesField";
import {
  MaskHappy,
  Megaphone,
  ArrowLeft,
  ArrowRight,
  Check,
  Confetti,
  ShieldCheck,
  Lock,
  Buildings,
} from "@phosphor-icons/react";
import type { Pronouns, TeamRole } from "@/types";

const PRONOUN_OPTIONS: { value: Pronouns; label: string }[] = [
  { value: "she/her", label: "she/her" },
  { value: "he/him", label: "he/him" },
  { value: "they/them", label: "they/them" },
  { value: "she/they", label: "she/they" },
  { value: "he/they", label: "he/they" },
  { value: "any pronouns", label: "any pronouns" },
  { value: "prefer not to say", label: "Prefer not to say" },
];

/* Theatre-maker "Your Primary Role" — grouped by the CreativeRole taxonomy
   (TALENT_DISCOVERY_SPEC). The label is what the person actually does at the
   theatre (board seats included); `teamRole` is the closest show-permissions
   enum value, used only for the session's active-role state. */
type PrimaryRoleOption = { value: string; label: string; teamRole: TeamRole };

const PRIMARY_ROLE_GROUPS: { group: string; options: PrimaryRoleOption[] }[] = [
  {
    group: "Leadership & Board",
    options: [
      { value: "artistic_director", label: "Artistic Director", teamRole: "director" },
      { value: "executive_director", label: "Executive / Managing Director", teamRole: "producer" },
      { value: "board_president", label: "Board President", teamRole: "producer" },
      { value: "board_member", label: "Board Member", teamRole: "producer" },
      { value: "producer", label: "Producer", teamRole: "producer" },
    ],
  },
  {
    group: "Direction",
    options: [
      { value: "director", label: "Director", teamRole: "director" },
      { value: "asst_director", label: "Assistant Director", teamRole: "asst_director" },
    ],
  },
  {
    group: "Music & Movement",
    options: [
      { value: "music_director", label: "Music Director", teamRole: "music_director" },
      { value: "choreographer", label: "Choreographer", teamRole: "choreographer" },
      { value: "accompanist", label: "Accompanist / Rehearsal Pianist", teamRole: "accompanist" },
    ],
  },
  {
    group: "Stage Management",
    options: [
      { value: "stage_manager", label: "Stage Manager", teamRole: "stage_manager" },
      { value: "asst_stage_manager", label: "Assistant Stage Manager", teamRole: "asst_stage_manager" },
    ],
  },
  {
    group: "Design & Technical",
    options: [
      { value: "technical_director", label: "Technical Director", teamRole: "producer" },
      { value: "set_designer", label: "Set Designer", teamRole: "producer" },
      { value: "costume_designer", label: "Costume Designer", teamRole: "producer" },
      { value: "lighting_designer", label: "Lighting Designer", teamRole: "producer" },
      { value: "sound_designer", label: "Sound Designer", teamRole: "producer" },
    ],
  },
  {
    group: "Front of House & Community",
    options: [
      { value: "house_manager", label: "House Manager", teamRole: "producer" },
      { value: "marketing", label: "Marketing & Publicity", teamRole: "producer" },
      { value: "volunteer_coordinator", label: "Volunteer Coordinator", teamRole: "producer" },
      { value: "teaching_artist", label: "Teaching Artist", teamRole: "producer" },
    ],
  },
  {
    group: "Something else",
    options: [{ value: "other", label: "Other", teamRole: "producer" }],
  },
];

const PRIMARY_ROLE_OPTIONS: PrimaryRoleOption[] = PRIMARY_ROLE_GROUPS.flatMap(
  (g) => g.options
);

const ACTOR_STEPS = ["Profile", "Talent", "Private", "Done"];
const MAKER_STEPS = ["You", "Theatre", "Done"];

type Path = "actor" | "maker" | "invited" | null;

const ORG_ROLE_LABEL: Record<string, string> = {
  owner: "an owner",
  admin: "an admin",
  member: "a member",
};

export default function OnboardingPage() {
  // On a hard load the session restores AFTER first render. The wizard seeds
  // its name/pronoun fields from the user at mount, so wait for the restore
  // and key on the user id — the prefills are then right on first paint.
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  return (
    <Suspense fallback={null}>
      <OnboardingWizard key={user?.id ?? "anon"} />
    </Suspense>
  );
}

function OnboardingWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get("next");
  const { user, updateUser, switchRole } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Landing CTAs can pre-select the fork (/signup?path=actor|maker → here).
  const pathHint = searchParams.get("path");
  const [path, setPath] = useState<Path>(
    pathHint === "actor" || pathHint === "maker" ? pathHint : null
  );
  const [step, setStep] = useState(0);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  // A theatre may have invited this email before the account existed. If so,
  // the person is greeted with "X invited you to join Y" and joins in one
  // step — never walked through "create your theatre". Cloud-only; mock mode
  // and any lookup failure fall back to the normal fork.
  // Two shapes of "invited": a still-pending invite, OR a membership that
  // sign-in already auto-claimed (claimPendingInvites runs at login, before
  // onboarding) — a brand-new account that confirmed email then signed in
  // arrives here as a member with onboarding still incomplete.
  const invitesQuery = useQuery({
    queryKey: ["myPendingInvites", user?.id],
    queryFn: async (): Promise<PendingOrgInvite[]> => {
      // Sign-in/restore fire the claim without awaiting it — finish it here
      // so a just-confirmed invitee's membership exists before we look.
      await claimPendingInvites();
      const [pending, memberships, seats] = await Promise.all([
        getMyPendingInvites(),
        getMyOrgMemberships(user?.id ?? "").catch(() => []),
        getMyTeamSeats(user?.id ?? ""),
      ]);
      const claimed: PendingOrgInvite[] = memberships
        .filter((m) => !pending.some((p) => p.orgId === m.org.id))
        .map((m) => ({
          id: `member-${m.org.id}`,
          orgId: m.org.id,
          orgName: m.org.name,
          role: m.role,
          invitedName: null,
          inviterName: null,
          alreadyMember: true,
        }));
      // Show-team seats (migration 029): a collaborator added to one
      // production, with no theatre membership of their own.
      const teamSeats: PendingOrgInvite[] = seats.map((s) => ({
        id: `team-${s.memberId}`,
        orgId: "",
        orgName: s.orgName ?? s.showTitle,
        role: "member",
        invitedName: null,
        inviterName: null,
        alreadyMember: true,
        kind: "team",
        showId: s.showId,
        showTitle: s.showTitle,
      }));
      return [...pending, ...claimed, ...teamSeats];
    },
    enabled: isSupabaseConfigured && !!user?.id && path === null,
    staleTime: 60_000,
  });
  const pendingInvites = invitesQuery.data ?? [];
  const [declinedInviteFlow, setDeclinedInviteFlow] = useState(false);
  const showInvitedPath =
    path === null && !declinedInviteFlow && pendingInvites.length > 0;

  // ── Shared identity ── (pre-filled from the auth provider, e.g. Google)
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [pronouns, setPronouns] = useState<Pronouns | "">(
    (user?.pronouns as Pronouns) ?? ""
  );

  // ── Actor: account holder / minor ──
  const [accountFor, setAccountFor] = useState<"me" | "child">("me");
  const [guardianName, setGuardianName] = useState("");
  const [guardianEmail, setGuardianEmail] = useState("");
  const [guardianPhone, setGuardianPhone] = useState("");

  // ── Actor: basics ──
  const [city, setCity] = useState("");
  const [stateVal, setStateVal] = useState("");
  const [travelRadius, setTravelRadius] = useState("");
  const [ageRangeLow, setAgeRangeLow] = useState("");
  const [ageRangeHigh, setAgeRangeHigh] = useState("");

  // ── Actor: talent ──
  const [heightInches, setHeightInches] = useState("");
  const [vocalRange, setVocalRange] = useState("");
  const [danceStyles, setDanceStyles] = useState<string[]>([]);
  const [specialSkills, setSpecialSkills] = useState("");
  const [bio, setBio] = useState("");

  // ── Actor: private ──
  const [phone, setPhone] = useState("");
  const [appearance, setAppearance] = useState("");
  const [accessibility, setAccessibility] = useState("");
  const [dealbreakers, setDealbreakers] = useState("");

  // ── Maker ──
  const [primaryRole, setPrimaryRole] = useState<string>("director");
  const [orgName, setOrgName] = useState("");
  const [dupMatches, setDupMatches] = useState<
    { id: string; name: string; city: string | null; state: string | null }[]
  >([]);
  const [dupAcknowledged, setDupAcknowledged] = useState(false);
  const [orgCity, setOrgCity] = useState("");
  const [orgState, setOrgState] = useState("");

  const num = (v: string) => (v.trim() ? parseFloat(v) : null);
  const csv = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);

  // ── Mutations ──
  const actorMutation = useMutation({
    mutationFn: async () => {
      const profile = {
          bio: bio.trim(),
          heightInches: num(heightInches),
          vocalRange: vocalRange.trim() || null,
          danceStyles,
          specialSkills: csv(specialSkills),
          ageRangeLow: num(ageRangeLow),
          ageRangeHigh: num(ageRangeHigh),
          locationCity: city.trim() || null,
          locationState: stateVal.trim() || null,
          travelRadius: num(travelRadius),
          isMinor: accountFor === "child",
          guardianName: accountFor === "child" ? guardianName.trim() || null : null,
          guardianEmail: accountFor === "child" ? guardianEmail.trim() || null : null,
          guardianPhone: accountFor === "child" ? guardianPhone.trim() || null : null,
          phone: phone.trim() || null,
          appearanceDescription: appearance.trim() || null,
          accessibilityNeeds: accessibility.trim() || null,
          dealbreakers: csv(dealbreakers),
      };
      if (isSupabaseConfigured) {
        return completeActorOnboarding({
          user: {
            id: user?.id ?? "",
            displayName: displayName.trim(),
            pronouns: (pronouns as Pronouns) || null,
          },
          profile,
        });
      }
      return createActorProfile({
        user: {
          id: user?.id ?? `actor-${Date.now()}`,
          email: user?.email ?? "",
          displayName: displayName.trim(),
          pronouns: (pronouns as Pronouns) || null,
        },
        profile,
      });
    },
    onSuccess: () => {
      updateUser({
        displayName: displayName.trim(),
        pronouns: (pronouns as Pronouns) || null,
        onboardingStep: "complete",
      });
      switchRole({ type: "actor" });
      track("onboarding_completed", { path: "actor" });
    },
    onError: () => toast("error", "Something went wrong. Please try again."),
  });

  const makerMutation = useMutation({
    mutationFn: () => {
      const org = {
        name: orgName.trim(),
        city: orgCity.trim() || null,
        state: orgState.trim() || null,
      };
      if (isSupabaseConfigured) {
        return completeMakerOnboarding({
          user: {
            id: user?.id ?? "",
            displayName: displayName.trim(),
            pronouns: (pronouns as Pronouns) || null,
          },
          org,
        });
      }
      return createOrg(org);
    },
    onSuccess: (newOrg) => {
      updateUser({
        displayName: displayName.trim(),
        pronouns: (pronouns as Pronouns) || null,
        onboardingStep: "complete",
      });
      // The freshly created theatre becomes the ACTIVE one (matters when the
      // user already belonged to another theatre) …
      if (user?.id && newOrg?.id) selectOrgForUser(user.id, newOrg.id);
      // … and must be visible to useOrg before /shows/new.
      queryClient.invalidateQueries({ queryKey: ["myOrg"] });
      const roleOption =
        PRIMARY_ROLE_OPTIONS.find((o) => o.value === primaryRole) ??
        PRIMARY_ROLE_OPTIONS[0];
      switchRole({ type: "team", showId: "show-1", teamRole: roleOption.teamRole });
      // Keep the person's REAL title: list them under Key People on their new
      // theatre (editable/removable any time from /org). Best-effort — never
      // blocks onboarding.
      if (newOrg?.id && roleOption.value !== "other") {
        createOrgLeader(newOrg.id, {
          name: displayName.trim(),
          title: roleOption.label,
          photoUrl: null,
        }).catch(() => {});
      }
      track("onboarding_completed", { path: "maker" });
    },
    onError: () => toast("error", "Something went wrong. Please try again."),
  });

  const invitedMutation = useMutation({
    mutationFn: () =>
      completeInvitedOnboarding({
        user: {
          id: user?.id ?? "",
          displayName: displayName.trim(),
          pronouns: (pronouns as Pronouns) || null,
        },
      }),
    onSuccess: () => {
      updateUser({
        displayName: displayName.trim(),
        pronouns: (pronouns as Pronouns) || null,
        onboardingStep: "complete",
      });
      // Make the theatre that invited them the ACTIVE one, and make sure
      // useOrg sees the new membership before /org renders.
      const first = pendingInvites[0];
      if (user?.id && first && first.orgId) selectOrgForUser(user.id, first.orgId);
      queryClient.invalidateQueries({ queryKey: ["myOrg"] });
      queryClient.invalidateQueries({ queryKey: ["myPendingInvites"] });
      const roleOption =
        PRIMARY_ROLE_OPTIONS.find((o) => o.value === primaryRole) ??
        PRIMARY_ROLE_OPTIONS[0];
      switchRole({ type: "team", showId: first?.showId ?? "show-1", teamRole: roleOption.teamRole });
      track("onboarding_completed", { path: first?.kind === "team" ? "team" : "invited" });
      // A show-team seat lands on that show; a theatre member on the theatre.
      router.push(
        first?.kind === "team" && first.showId ? `/shows/${first.showId}/setup` : "/org"
      );
    },
    onError: () => toast("error", "Something went wrong. Please try again."),
  });

  function submitInvited() {
    setHasAttemptedSubmit(true);
    if (!displayName.trim()) return;
    invitedMutation.mutate();
  }

  // ── Validation ──
  const actorProfileValid =
    displayName.trim() !== "" &&
    city.trim() !== "" &&
    stateVal.trim() !== "" &&
    (accountFor === "me" ||
      (guardianName.trim() !== "" && guardianEmail.trim() !== ""));

  const makerYouValid = displayName.trim() !== "";
  const makerTheatreValid =
    orgName.trim() !== "" && orgCity.trim() !== "" && orgState.trim() !== "";

  function advanceActorProfile() {
    setHasAttemptedSubmit(true);
    if (!actorProfileValid) return;
    setHasAttemptedSubmit(false);
    setStep(1);
  }

  function advanceMakerYou() {
    setHasAttemptedSubmit(true);
    if (!makerYouValid) return;
    setHasAttemptedSubmit(false);
    setStep(1);
  }

  function finishActor() {
    actorMutation.mutate(undefined, { onSuccess: () => setStep(3) });
  }

  async function submitMakerTheatre() {
    setHasAttemptedSubmit(true);
    if (!makerTheatreValid) return;
    // Duplicate-theatre guard (QC #26): warn once before creating a theatre
    // whose name matches an existing one. Never blocks — "Create anyway"
    // (dupAcknowledged) proceeds. Check failures are treated as no-matches.
    if (!dupAcknowledged) {
      try {
        const matches = await findSimilarOrgs(orgName, orgState.trim() || null);
        if (matches.length > 0) {
          setDupMatches(matches.slice(0, 3));
          return;
        }
      } catch {
        // never block creation on the check
      }
    }
    makerMutation.mutate(undefined, {
      onSuccess: () => {
        setHasAttemptedSubmit(false);
        setStep(2);
      },
    });
  }

  // ════════════════════════════════════════════════
  // INVITED PATH — "X invited you to join Y"
  // ════════════════════════════════════════════════
  // Hold the fork for a beat while we check for an invite, so an invited
  // person never sees "I'm a theatre maker" flash first.
  if (path === null && invitesQuery.isLoading) {
    return <div className="max-w-2xl mx-auto px-6 py-12" aria-busy="true" />;
  }

  if (showInvitedPath) {
    const invite = pendingInvites[0];
    const extraCount = pendingInvites.length - 1;
    const isTeam = invite.kind === "team";
    const joinTarget = isTeam ? invite.showTitle ?? "the show" : invite.orgName;
    return (
      <div className="max-w-2xl mx-auto px-6 py-12">
        <div className="text-center mb-8 animate-fade-up">
          <div className="w-14 h-14 rounded-2xl bg-stage-100 flex items-center justify-center mx-auto mb-4">
            <Buildings className="w-7 h-7 text-stage-600" weight="duotone" />
          </div>
          <h1 className="text-3xl font-display text-curtain-900 mb-2">
            {isTeam ? `You're on the team for ${invite.showTitle}` : `You're invited to ${invite.orgName}`}
          </h1>
          <p className="text-sm text-clay-500 max-w-md mx-auto">
            {isTeam
              ? `You've been added to the production team for ${invite.showTitle}${invite.orgName && invite.orgName !== invite.showTitle ? ` at ${invite.orgName}` : ""}.`
              : invite.alreadyMember
              ? `You've been added to ${invite.orgName} as ${ORG_ROLE_LABEL[invite.role] ?? "a member"}.`
              : `${invite.inviterName ?? "Someone"} added you to ${invite.orgName} as ${ORG_ROLE_LABEL[invite.role] ?? "a member"}.`}
            {extraCount > 0 &&
              ` You also have ${extraCount} more theatre invite${extraCount === 1 ? "" : "s"} waiting.`}{" "}
            Tell us how you&apos;d like to appear and you&apos;re in.
          </p>
        </div>

        <Card variant="elevated" padding="spacious" className="animate-fade-up">
          <div className="flex flex-col gap-4">
            <Input
              label="Your Name *"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              error={
                hasAttemptedSubmit && !displayName.trim() ? "Required" : undefined
              }
            />
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-curtain-700 tracking-wide">
                Pronouns
              </label>
              <select
                value={pronouns}
                onChange={(e) => setPronouns(e.target.value as Pronouns | "")}
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-cream-300 bg-cream-50 outline-none focus:ring-2 focus:ring-curtain-200 focus:border-curtain-300"
              >
                <option value="">Select pronouns</option>
                {PRONOUN_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-curtain-700 tracking-wide">
                What you do at {joinTarget}
              </label>
              <select
                value={primaryRole}
                onChange={(e) => setPrimaryRole(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-cream-300 bg-cream-50 outline-none focus:ring-2 focus:ring-curtain-200 focus:border-curtain-300"
              >
                {PRIMARY_ROLE_GROUPS.map((group) => (
                  <optgroup key={group.group} label={group.group}>
                    {group.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mt-8">
            <button
              type="button"
              className="text-xs text-clay-500 hover:text-curtain-700 underline-offset-2 hover:underline text-left"
              onClick={() => setDeclinedInviteFlow(true)}
            >
              Not here for {joinTarget}? Set up as an actor or start your own theatre
            </button>
            <Button
              onClick={submitInvited}
              loading={invitedMutation.isPending}
              icon={<ArrowRight className="w-4 h-4" weight="bold" />}
            >
              {isTeam ? "Go to the show" : `Join ${invite.orgName}`}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // ════════════════════════════════════════════════
  // FORK SCREEN
  // ════════════════════════════════════════════════
  if (path === null) {
    return (
      <div className="max-w-2xl mx-auto px-6 py-12">
        <div className="text-center mb-8 animate-fade-up">
          <h1 className="text-3xl font-display text-curtain-900 mb-2">
            Welcome to Overture
          </h1>
          <p className="text-sm text-clay-500">
            How will you use Overture? You can always do both later.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 animate-fade-up">
          <Card
            variant="elevated"
            padding="spacious"
            interactive
            onClick={() => {
              setPath("actor");
              setStep(0);
            }}
            className="text-center"
          >
            <div className="w-14 h-14 rounded-2xl bg-stage-100 flex items-center justify-center mx-auto mb-4">
              <MaskHappy className="w-7 h-7 text-stage-600" weight="duotone" />
            </div>
            <p className="text-lg font-display text-curtain-900 mb-1">
              I&apos;m an actor
            </p>
            <p className="text-xs text-clay-500">
              Build a profile, discover auditions, and get cast.
            </p>
          </Card>

          <Card
            variant="elevated"
            padding="spacious"
            interactive
            onClick={() => {
              setPath("maker");
              setStep(0);
            }}
            className="text-center"
          >
            <div className="w-14 h-14 rounded-2xl bg-stage-100 flex items-center justify-center mx-auto mb-4">
              <Megaphone className="w-7 h-7 text-stage-600" weight="duotone" />
            </div>
            <p className="text-lg font-display text-curtain-900 mb-1">
              I&apos;m a theatre maker
            </p>
            <p className="text-xs text-clay-500">
              Cast a show, run auditions, and build your company.
            </p>
          </Card>
        </div>
      </div>
    );
  }

  // ════════════════════════════════════════════════
  // ACTOR WIZARD
  // ════════════════════════════════════════════════
  if (path === "actor") {
    return (
      <div className="max-w-2xl mx-auto px-6 py-8">
        <StepIndicator steps={ACTOR_STEPS} currentStep={step} />

        {/* STEP 0 — Profile */}
        {step === 0 && (
          <div className="animate-fade-up">
            <h1 className="text-3xl font-display text-curtain-900 mb-1">
              Your profile
            </h1>
            <p className="text-sm text-clay-500 mb-6">
              The essentials so directors can find you.
            </p>

            {/* Account holder toggle */}
            <SectionHeader>Who is this account for?</SectionHeader>
            <div className="grid grid-cols-2 gap-3 mb-5">
              <button
                onClick={() => setAccountFor("me")}
                className={`px-4 py-3 rounded-xl border text-sm font-semibold transition-colors ${
                  accountFor === "me"
                    ? "border-stage-400 bg-stage-50 text-curtain-900"
                    : "border-cream-300 bg-white text-clay-500 hover:border-cream-400"
                }`}
              >
                Me (I&apos;m 18+)
              </button>
              <button
                onClick={() => setAccountFor("child")}
                className={`px-4 py-3 rounded-xl border text-sm font-semibold transition-colors ${
                  accountFor === "child"
                    ? "border-stage-400 bg-stage-50 text-curtain-900"
                    : "border-cream-300 bg-white text-clay-500 hover:border-cream-400"
                }`}
              >
                My child
              </button>
            </div>

            {accountFor === "child" && (
              <Card variant="flat" className="mb-5 animate-fade-up">
                <div className="flex items-start gap-2.5 mb-4">
                  <ShieldCheck
                    className="w-5 h-5 text-stage-500 flex-shrink-0 mt-0.5"
                    weight="duotone"
                  />
                  <p className="text-xs text-clay-600 leading-relaxed">
                    You&apos;ll manage this profile as the guardian. Production
                    teams see your contact info, and you stay in control until
                    your child turns 18. You can add more children later from
                    your account.
                  </p>
                </div>
                <div className="flex flex-col gap-3">
                  <Input
                    label="Guardian Name *"
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    error={
                      hasAttemptedSubmit && !guardianName.trim()
                        ? "Required"
                        : undefined
                    }
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Guardian Email *"
                      type="email"
                      value={guardianEmail}
                      onChange={(e) => setGuardianEmail(e.target.value)}
                      error={
                        hasAttemptedSubmit && !guardianEmail.trim()
                          ? "Required"
                          : undefined
                      }
                    />
                    <Input
                      label="Guardian Phone"
                      type="tel"
                      value={guardianPhone}
                      onChange={(e) => setGuardianPhone(e.target.value)}
                    />
                  </div>
                </div>
              </Card>
            )}

            <div className="flex flex-col gap-4">
              <Input
                label={accountFor === "child" ? "Child's Name *" : "Display Name *"}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                error={
                  hasAttemptedSubmit && !displayName.trim()
                    ? "Required"
                    : undefined
                }
              />
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-curtain-700 tracking-wide">
                  Pronouns
                </label>
                <select
                  value={pronouns}
                  onChange={(e) => setPronouns(e.target.value as Pronouns | "")}
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-cream-300 bg-cream-50 outline-none focus:ring-2 focus:ring-curtain-200 focus:border-curtain-300"
                >
                  <option value="">Select pronouns</option>
                  {PRONOUN_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="City *"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  error={hasAttemptedSubmit && !city.trim() ? "Required" : undefined}
                />
                <Input
                  label="State *"
                  placeholder="CA"
                  value={stateVal}
                  onChange={(e) => setStateVal(e.target.value)}
                  error={
                    hasAttemptedSubmit && !stateVal.trim() ? "Required" : undefined
                  }
                />
                <Input
                  label="Travel Radius (mi)"
                  type="number"
                  value={travelRadius}
                  onChange={(e) => setTravelRadius(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Age Range Low"
                  type="number"
                  value={ageRangeLow}
                  onChange={(e) => setAgeRangeLow(e.target.value)}
                />
                <Input
                  label="Age Range High"
                  type="number"
                  value={ageRangeHigh}
                  onChange={(e) => setAgeRangeHigh(e.target.value)}
                />
              </div>
            </div>

            <div className="flex justify-between mt-8">
              <Button variant="ghost" onClick={() => setPath(null)}>
                Back
              </Button>
              <Button
                onClick={advanceActorProfile}
                icon={<ArrowRight className="w-4 h-4" weight="bold" />}
              >
                Continue
              </Button>
            </div>
          </div>
        )}

        {/* STEP 1 — Talent */}
        {step === 1 && (
          <div className="animate-fade-up">
            <h1 className="text-3xl font-display text-curtain-900 mb-1">
              Your talent
            </h1>
            <p className="text-sm text-clay-500 mb-6">
              What you bring to the stage. All optional — add what you like.
            </p>

            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Height (inches)"
                  type="number"
                  placeholder="e.g. 65"
                  value={heightInches}
                  onChange={(e) => setHeightInches(e.target.value)}
                />
                <Input
                  label="Vocal Range"
                  placeholder="e.g. Mezzo A3-C6"
                  value={vocalRange}
                  onChange={(e) => setVocalRange(e.target.value)}
                />
              </div>
              <DanceStylesField value={danceStyles} onChange={setDanceStyles} />
              <Input
                label="Special Skills"
                placeholder="Comma separated: Guitar, Dialects"
                value={specialSkills}
                onChange={(e) => setSpecialSkills(e.target.value)}
              />
              <Textarea
                label="Bio"
                rows={4}
                placeholder="Tell directors about yourself..."
                value={bio}
                onChange={(e) => setBio(e.target.value)}
              />
            </div>

            <div className="flex justify-between mt-8">
              <Button
                variant="ghost"
                onClick={() => setStep(0)}
                icon={<ArrowLeft className="w-4 h-4" weight="bold" />}
              >
                Back
              </Button>
              <Button
                onClick={() => setStep(2)}
                icon={<ArrowRight className="w-4 h-4" weight="bold" />}
              >
                Continue
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2 — Private */}
        {step === 2 && (
          <div className="animate-fade-up">
            <h1 className="text-3xl font-display text-curtain-900 mb-1">
              Private details
            </h1>
            <div className="flex items-center gap-1.5 mb-6">
              <Lock className="w-3.5 h-3.5 text-clay-400" weight="duotone" />
              <p className="text-sm text-clay-500">
                Only you &amp; production teams for shows you join can see these.
              </p>
            </div>

            <div className="flex flex-col gap-4">
              <Input
                label="Phone"
                type="tel"
                placeholder="(555) 555-0100"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
              <div>
                <Textarea
                  label="I describe myself as..."
                  rows={2}
                  placeholder="How you'd describe your appearance — in your own words"
                  value={appearance}
                  onChange={(e) => setAppearance(e.target.value)}
                />
                <p className="text-[11px] text-clay-400 mt-1">
                  Helps directors understand your range. Never shown publicly.
                </p>
              </div>
              <div>
                <Textarea
                  label="Accessibility & Accommodation Needs"
                  rows={2}
                  placeholder="Anything production teams should know to support you"
                  value={accessibility}
                  onChange={(e) => setAccessibility(e.target.value)}
                />
                <p className="text-[11px] text-clay-400 mt-1">
                  Only visible to you — a private reference for your own use.
                </p>
              </div>
              <div>
                <Input
                  label="Dealbreakers"
                  placeholder="Comma separated: nudity, stage combat"
                  value={dealbreakers}
                  onChange={(e) => setDealbreakers(e.target.value)}
                />
                <p className="text-[11px] text-clay-400 mt-1">
                  Shows with matching content advisories won&apos;t appear in your
                  Discover feed.
                </p>
              </div>
            </div>

            <div className="flex justify-between mt-8">
              <Button
                variant="ghost"
                onClick={() => setStep(1)}
                icon={<ArrowLeft className="w-4 h-4" weight="bold" />}
              >
                Back
              </Button>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={finishActor}
                  loading={actorMutation.isPending}
                >
                  Skip
                </Button>
                <Button
                  onClick={finishActor}
                  loading={actorMutation.isPending}
                  icon={<Check className="w-4 h-4" weight="bold" />}
                >
                  Finish
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3 — Done */}
        {step === 3 && (
          <div className="animate-fade-up text-center py-8">
            <div className="w-16 h-16 rounded-full bg-stage-100 flex items-center justify-center mx-auto mb-5">
              <Confetti className="w-8 h-8 text-stage-600" weight="duotone" />
            </div>
            <h1 className="text-3xl font-display text-curtain-900 mb-2">
              You&apos;re all set
              {displayName ? `, ${displayName.split(" ")[0]}` : ""}!
            </h1>
            <p className="text-sm text-clay-500 mb-8 max-w-sm mx-auto">
              Your profile is live. Start discovering auditions near you — and
              flesh out the rest of your profile any time.
            </p>
            <Button
              size="lg"
              onClick={() => router.push(next ?? "/discover")}
              icon={<ArrowRight className="w-4 h-4" weight="bold" />}
            >
              {next ? "Pick Up Where You Left Off" : "Start Exploring"}
            </Button>
          </div>
        )}
      </div>
    );
  }

  // ════════════════════════════════════════════════
  // THEATRE-MAKER WIZARD
  // ════════════════════════════════════════════════
  return (
    <div className="max-w-2xl mx-auto px-6 py-8">
      <StepIndicator steps={MAKER_STEPS} currentStep={step} />

      {/* STEP 0 — You */}
      {step === 0 && (
        <div className="animate-fade-up">
          <h1 className="text-3xl font-display text-curtain-900 mb-1">
            About you
          </h1>
          <p className="text-sm text-clay-500 mb-6">
            How you&apos;ll show up to your cast and crew.
          </p>

          <div className="flex flex-col gap-4">
            <Input
              label="Your Name *"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              error={
                hasAttemptedSubmit && !displayName.trim() ? "Required" : undefined
              }
            />
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-curtain-700 tracking-wide">
                Pronouns
              </label>
              <select
                value={pronouns}
                onChange={(e) => setPronouns(e.target.value as Pronouns | "")}
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-cream-300 bg-cream-50 outline-none focus:ring-2 focus:ring-curtain-200 focus:border-curtain-300"
              >
                <option value="">Select pronouns</option>
                {PRONOUN_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-curtain-700 tracking-wide">
                Your Primary Role
              </label>
              <select
                value={primaryRole}
                onChange={(e) => setPrimaryRole(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-cream-300 bg-cream-50 outline-none focus:ring-2 focus:ring-curtain-200 focus:border-curtain-300"
              >
                {PRIMARY_ROLE_GROUPS.map((group) => (
                  <optgroup key={group.group} label={group.group}>
                    {group.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-between mt-8">
            <Button variant="ghost" onClick={() => setPath(null)}>
              Back
            </Button>
            <Button
              onClick={advanceMakerYou}
              icon={<ArrowRight className="w-4 h-4" weight="bold" />}
            >
              Continue
            </Button>
          </div>
        </div>
      )}

      {/* STEP 1 — Theatre */}
      {step === 1 && (
        <div className="animate-fade-up">
          <h1 className="text-3xl font-display text-curtain-900 mb-1">
            Your theatre
          </h1>
          <p className="text-sm text-clay-500 mb-6">
            The company you&apos;re casting for. You can update this later.
          </p>

          <div className="flex flex-col gap-4">
            <Input
              label="Theatre / Company Name *"
              placeholder="North County Theatre"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              error={hasAttemptedSubmit && !orgName.trim() ? "Required" : undefined}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="City *"
                value={orgCity}
                onChange={(e) => setOrgCity(e.target.value)}
                error={
                  hasAttemptedSubmit && !orgCity.trim() ? "Required" : undefined
                }
              />
              <Input
                label="State *"
                placeholder="CA"
                value={orgState}
                onChange={(e) => setOrgState(e.target.value)}
                error={
                  hasAttemptedSubmit && !orgState.trim() ? "Required" : undefined
                }
              />
            </div>
          </div>

          {dupMatches.length > 0 && !dupAcknowledged && (
            <Card variant="highlighted" padding="standard" className="mt-6">
              <p className="text-sm font-semibold text-curtain-900 mb-1">
                {dupMatches.length === 1
                  ? `A theatre named ${dupMatches[0].name} already exists${dupMatches[0].city ? ` in ${dupMatches[0].city}` : ""}.`
                  : "Theatres with this name already exist:"}
              </p>
              {dupMatches.length > 1 && (
                <ul className="text-sm text-curtain-800 mb-1 list-disc ml-5">
                  {dupMatches.map((m) => (
                    <li key={m.id}>
                      {m.name}
                      {m.city ? ` — ${m.city}${m.state ? `, ${m.state}` : ""}` : ""}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-sm text-clay-500 mb-3">
                Is that yours? Ask an admin there to invite you with the email
                you signed up with and you&apos;ll be added automatically — no
                need to create a duplicate.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setDupMatches([])}>
                  That&apos;s my theatre — I&apos;ll ask for an invite
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDupAcknowledged(true);
                    makerMutation.mutate(undefined, {
                      onSuccess: () => {
                        setHasAttemptedSubmit(false);
                        setStep(2);
                      },
                    });
                  }}
                >
                  Create anyway
                </Button>
              </div>
            </Card>
          )}

          <div className="flex justify-between mt-8">
            <Button
              variant="ghost"
              onClick={() => setStep(0)}
              icon={<ArrowLeft className="w-4 h-4" weight="bold" />}
            >
              Back
            </Button>
            <Button
              onClick={submitMakerTheatre}
              loading={makerMutation.isPending}
              icon={<Check className="w-4 h-4" weight="bold" />}
            >
              Finish
            </Button>
          </div>
        </div>
      )}

      {/* STEP 2 — Done */}
      {step === 2 && (
        <div className="animate-fade-up text-center py-8">
          <div className="w-16 h-16 rounded-full bg-stage-100 flex items-center justify-center mx-auto mb-5">
            <Confetti className="w-8 h-8 text-stage-600" weight="duotone" />
          </div>
          <h1 className="text-3xl font-display text-curtain-900 mb-2">
            {orgName || "Your theatre"} is ready
          </h1>
          <p className="text-sm text-clay-500 mb-8 max-w-sm mx-auto">
            Next, create your first show — add roles, set an audition schedule,
            and start finding your cast.
          </p>
          <Button
            size="lg"
            onClick={() => router.push("/shows/new")}
            icon={<ArrowRight className="w-4 h-4" weight="bold" />}
          >
            Create Your First Show
          </Button>
        </div>
      )}
    </div>
  );
}
