"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/features/auth/AuthContext";
import { isSupabaseConfigured, getSupabase } from "@/lib/supabase/client";
import { getHomeRoute } from "@/lib/api/client";
import { Button, useToast } from "@/components/ui";
import { CircleNotch } from "@phosphor-icons/react";

/* ============================================================
   Reset password — where the recovery email's link lands.
   supabase-js reads the recovery token out of the URL and opens
   a session; once AuthContext reports a user we show the new-
   password form and save it with auth.updateUser. No session
   after a few seconds = the link was used already or expired.
   ============================================================ */

export default function ResetPasswordPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { user, isLoading } = useAuth();
  const [timedOut, setTimedOut] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  // Give supabase-js a moment to turn the link into a session before we
  // call the link dead (it processes the URL hash asynchronously).
  useEffect(() => {
    if (user || isLoading) return;
    const t = setTimeout(() => setTimedOut(true), 6000);
    return () => clearTimeout(t);
  }, [user, isLoading]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Those passwords don't match.");
      return;
    }
    if (!isSupabaseConfigured) {
      setError("Password reset works with the live app, not the demo.");
      return;
    }
    setPending(true);
    try {
      const { error: updateError } = await getSupabase().auth.updateUser({ password });
      if (updateError) throw new Error(updateError.message);
      setDone(true);
      toast("success", "Password updated — you're signed in.");
      const dest = user ? await getHomeRoute(user.id) : "/discover";
      router.replace(dest);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't update your password. Please try again."
      );
      setPending(false);
    }
  };

  if (!isSupabaseConfigured) {
    return (
      <Shell title="Reset your password" subtitle="Available with the live app.">
        <BackToSignIn />
      </Shell>
    );
  }

  if (!user) {
    if (timedOut) {
      return (
        <Shell
          title="This link has expired"
          subtitle="Reset links work once and last an hour. Request a fresh one and you'll be back in."
        >
          <Link href="/forgot-password" className="block">
            <Button size="lg" className="w-full">Send a new link</Button>
          </Link>
          <BackToSignIn />
        </Shell>
      );
    }
    return (
      <div className="flex flex-col items-center gap-4">
        <CircleNotch className="w-8 h-8 text-stage-400 animate-spin" weight="bold" />
        <p className="text-sm text-curtain-300">Opening your reset link&hellip;</p>
      </div>
    );
  }

  return (
    <Shell
      title="Choose a new password"
      subtitle={`For ${user.email}. At least 8 characters.`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1">
          <label className="text-xs font-semibold text-curtain-300 tracking-wide">
            New password
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
            className="w-full px-3 py-2.5 text-sm rounded-xl border border-curtain-700 bg-curtain-800 text-white placeholder:text-curtain-500 focus:ring-2 focus:ring-stage-500 focus:border-stage-500 outline-none"
            placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-semibold text-curtain-300 tracking-wide">
            Confirm new password
          </label>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            className="w-full px-3 py-2.5 text-sm rounded-xl border border-curtain-700 bg-curtain-800 text-white placeholder:text-curtain-500 focus:ring-2 focus:ring-stage-500 focus:border-stage-500 outline-none"
            placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;"
          />
        </div>
        {error && (
          <p className="text-xs text-ruby-400" role="alert">
            {error}
          </p>
        )}
        <Button size="lg" className="w-full" loading={pending || done}>
          Save new password
        </Button>
      </form>
    </Shell>
  );
}

function Shell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="w-full max-w-sm">
      <div className="flex flex-col items-center mb-10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-mark.png" alt="" className="w-14 h-14 mb-4" />
        <h1 className="text-3xl font-display text-white mb-1 text-center">{title}</h1>
        <p className="text-sm text-curtain-300 text-center">{subtitle}</p>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}

function BackToSignIn() {
  return (
    <p className="text-xs text-curtain-500 mt-2 text-center">
      <Link href="/login" className="text-stage-400 hover:text-stage-300">
        Back to sign in
      </Link>
    </p>
  );
}
