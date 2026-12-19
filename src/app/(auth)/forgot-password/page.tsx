"use client";

import { useState } from "react";
import Link from "next/link";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { sendPasswordResetEmail } from "@/lib/api/client";
import { Button } from "@/components/ui";
import { EnvelopeSimple } from "@phosphor-icons/react";

/* ============================================================
   Forgot password — ask for the email, send Supabase's recovery
   link (lands on /reset-password). We never say whether the
   address has an account: the same "check your inbox" message
   either way, so the form can't be used to probe for members.
   ============================================================ */

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim()) {
      setError("Enter the email you signed up with.");
      return;
    }
    if (!isSupabaseConfigured) {
      setError("Password reset works with the live app, not the demo.");
      return;
    }
    setPending(true);
    try {
      await sendPasswordResetEmail(
        email,
        `${window.location.origin}/reset-password`
      );
      setSent(true);
    } catch (err) {
      // Supabase rate-limits this; surface its message rather than a shrug.
      setError(
        err instanceof Error ? err.message : "Couldn't send the email. Please try again."
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="w-full max-w-sm">
      <div className="flex flex-col items-center mb-10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-mark.png" alt="" className="w-14 h-14 mb-4" />
        <h1 className="text-3xl font-display text-white mb-1">Reset your password</h1>
        <p className="text-sm text-curtain-300 text-center">
          {sent
            ? "Check your inbox."
            : "We'll email you a link to choose a new one."}
        </p>
      </div>

      {sent ? (
        <div className="p-5 rounded-xl bg-curtain-800/60 border border-curtain-700 text-center">
          <EnvelopeSimple className="w-8 h-8 text-stage-400 mx-auto mb-3" weight="duotone" />
          <p className="text-sm text-curtain-200 mb-2">
            If there&apos;s an Overture account for <span className="font-semibold text-white">{email.trim()}</span>,
            a reset link is on its way. It&apos;s good for an hour.
          </p>
          <p className="text-xs text-curtain-400">
            Nothing after a few minutes? Check spam, or make sure that&apos;s the
            address you signed up with. If you signed up with Google, just use
            &ldquo;Continue with Google&rdquo; — there&apos;s no password to reset.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-curtain-300 tracking-wide">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoFocus
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-curtain-700 bg-curtain-800 text-white placeholder:text-curtain-500 focus:ring-2 focus:ring-stage-500 focus:border-stage-500 outline-none"
              placeholder="you@email.com"
            />
          </div>
          {error && (
            <p className="text-xs text-ruby-400" role="alert">
              {error}
            </p>
          )}
          <Button size="lg" className="w-full" loading={pending}>
            Email me a reset link
          </Button>
        </form>
      )}

      <p className="text-xs text-curtain-500 mt-6 text-center">
        <Link href="/login" className="text-stage-400 hover:text-stage-300">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
