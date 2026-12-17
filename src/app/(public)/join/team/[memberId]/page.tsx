"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/features/auth/AuthContext";
import {
  acceptTeamInvite,
  getTeamInvite,
  rememberPendingTeamInvite,
  forgetPendingTeamInvite,
} from "@/lib/api/client";
import { track } from "@/lib/analytics";
import { Button, Card } from "@/components/ui";
import { UsersThree, CircleNotch, Warning } from "@phosphor-icons/react";

/* ============================================================
   /join/team/[memberId] — show-team invite landing (migration
   029). Mirrors /join/[inviteId]: anonymous → remember + create
   account / sign in; signed in → accept (confirm when the email
   differs). Lands on the show's setup page.
   ============================================================ */

export default function JoinTeamPage() {
  const params = useParams<{ memberId: string }>();
  const memberId = params.memberId;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, isLoading: authLoading } = useAuth();

  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const autoHandled = useRef(false);

  const inviteQuery = useQuery({
    queryKey: ["teamInvite", memberId, user?.id ?? "anon"],
    queryFn: () => getTeamInvite(memberId),
    enabled: !!memberId && !authLoading,
    retry: 1,
  });
  const invite = inviteQuery.data;

  useEffect(() => {
    if (memberId && invite && invite.status === "pending" && !user) {
      rememberPendingTeamInvite(memberId);
    }
  }, [memberId, invite, user]);

  async function accept() {
    if (!user || !invite) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const showId = await acceptTeamInvite(invite.id);
      forgetPendingTeamInvite();
      queryClient.invalidateQueries({ queryKey: ["myPendingInvites"] });
      queryClient.invalidateQueries({ queryKey: ["myShows"] });
      track("team_invite_accepted", { showId });
      const dest = `/shows/${showId}/setup`;
      router.replace(
        user.onboardingStep !== "complete"
          ? `/onboarding?next=${encodeURIComponent(dest)}`
          : dest
      );
    } catch (e) {
      setAcceptError(e instanceof Error ? e.message : "Couldn't accept the invite.");
      setAccepting(false);
    }
  }

  useEffect(() => {
    if (!user || !invite || autoHandled.current) return;
    if (invite.viewerIsMember) {
      autoHandled.current = true;
      router.replace(`/shows/${invite.showId}/setup`);
      return;
    }
    if (invite.status === "pending" && invite.viewerMatches) {
      autoHandled.current = true;
      void accept();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, invite]);

  const returnHere = encodeURIComponent(`/join/team/${memberId}`);

  if (authLoading || inviteQuery.isLoading) {
    return (
      <div className="max-w-md mx-auto px-6 py-24 flex flex-col items-center gap-3">
        <CircleNotch className="w-7 h-7 text-stage-500 animate-spin" weight="bold" />
        <p className="text-sm text-clay-500">Looking up your invitation…</p>
      </div>
    );
  }

  if (inviteQuery.isError) {
    return (
      <Shell icon="warn" title="Couldn't load this invitation">
        <p className="text-sm text-clay-500 mb-6">
          Something went wrong on our side. Please try the link again in a moment.
        </p>
        <Button onClick={() => inviteQuery.refetch()}>Try again</Button>
      </Shell>
    );
  }

  if (!invite) {
    return (
      <Shell icon="warn" title="This invite link isn't valid">
        <p className="text-sm text-clay-500 mb-6">
          It may have been copied incompletely, or the show removed this seat. Ask
          the show to add you again, or to copy the link from their Team card.
        </p>
        <Link href="/" className="text-sm font-medium text-stage-600 hover:text-stage-700">
          Back to Overture
        </Link>
      </Shell>
    );
  }

  const where = invite.orgName ? `${invite.showTitle} at ${invite.orgName}` : invite.showTitle;
  const inviter = invite.inviterName ?? invite.orgName ?? "The show";

  if (invite.status === "claimed" && !invite.viewerIsMember) {
    return (
      <Shell icon="warn" title="This invite has already been used">
        <p className="text-sm text-clay-500 mb-6">
          Someone has already joined the team for {invite.showTitle} with this link.{" "}
          {user
            ? "If that was you under a different account, sign out and sign back in with it. Otherwise ask the show to add you again."
            : "If that was you, sign in with that account. Otherwise ask the show to add you again."}
        </p>
        {!user && (
          <Button onClick={() => router.push(`/login?next=${returnHere}`)}>Sign in</Button>
        )}
      </Shell>
    );
  }

  if (!user) {
    return (
      <Shell icon="team" title={`You're on the team for ${invite.showTitle}`}>
        <p className="text-sm text-clay-500 mb-6">
          {inviter} added you to the production team for {where} as {invite.role}.
          Create a free account or sign in and you&apos;ll be connected to the show.
          Any email address works.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Button size="lg" onClick={() => router.push(`/signup?next=${returnHere}`)}>
            Create an account
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => router.push(`/login?next=${returnHere}`)}
          >
            I already have one
          </Button>
        </div>
      </Shell>
    );
  }

  const needsConfirm = !invite.viewerMatches && !invite.viewerIsMember;
  return (
    <Shell icon="team" title={`Join the team for ${invite.showTitle}`}>
      <p className="text-sm text-clay-500 mb-2">
        {inviter} added you to {where} as {invite.role}.
      </p>
      {needsConfirm && invite.emailHint && (
        <p className="text-xs text-clay-500 mb-6">
          This invite was sent to <span className="font-semibold">{invite.emailHint}</span>.
          You&apos;re signed in as <span className="font-semibold">{user.email}</span> —
          that&apos;s fine, the show will see this account.
        </p>
      )}
      {acceptError && (
        <p className="text-sm text-ruby-600 mb-4" role="alert">
          {acceptError}
        </p>
      )}
      <div className="flex flex-col sm:flex-row gap-3 justify-center">
        <Button size="lg" onClick={accept} loading={accepting}>
          Join the team
        </Button>
        {needsConfirm && (
          <Button
            size="lg"
            variant="outline"
            onClick={() => router.push(`/login?next=${returnHere}`)}
          >
            Use a different account
          </Button>
        )}
      </div>
    </Shell>
  );
}

function Shell({
  icon,
  title,
  children,
}: {
  icon: "team" | "warn";
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="max-w-xl mx-auto px-6 py-16">
      <Card variant="elevated" padding="spacious" className="text-center animate-fade-up">
        <div className="w-14 h-14 rounded-2xl bg-stage-100 flex items-center justify-center mx-auto mb-4">
          {icon === "team" ? (
            <UsersThree className="w-7 h-7 text-stage-600" weight="duotone" />
          ) : (
            <Warning className="w-7 h-7 text-stage-600" weight="duotone" />
          )}
        </div>
        <h1 className="text-3xl font-display text-curtain-900 mb-3">{title}</h1>
        {children}
      </Card>
    </div>
  );
}
