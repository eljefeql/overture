"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

const noopSubscribe = () => () => {};
/** false during SSR/hydration, true once on the client — no setState-in-effect. */
function useMounted(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}
import { X } from "@phosphor-icons/react";

type Props = {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  className?: string;
};

export function Modal({ open, onClose, title, children, className }: Props) {
  // Close on escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  // Prevent body scroll when open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  // Portal target (client only). Prod incident 2026-12-17: a modal rendered
  // inside a Card with `animate-fade-up` was positioned relative to the CARD,
  // not the screen — the finished animation leaves a transform on the card,
  // which makes it the containing block for `fixed` descendants. On a phone
  // the "Review & Send Invitations" sheet landed below the viewport: a dim
  // screen and nothing to tap. Rendering at document.body makes `fixed`
  // mean the viewport again, for every modal anywhere in the tree.
  const mounted = useMounted();

  if (!open || !mounted) return null;
  const portalTarget = document.body;

  return createPortal(
    // Outer wrapper catches all clicks, prevents them from reaching page beneath.
    // Overlay layering scale (keep consistent across components):
    //   nav z-30 · SlidePanel z-40/z-50 · Modal z-[60] · Lightbox z-[70] · Toast z-[80]
    // Modals sit ABOVE the slide panel so panel-launched dialogs (e.g. Send
    // to Callback) are never buried under it.
    <div
      className="fixed inset-0 z-[60]"
      onClick={(e) => {
        // Only close if clicking the backdrop area (not the modal panel)
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-curtain-900/50 transition-opacity"
        aria-hidden
      />

      {/* Modal — bottom sheet on mobile, centered on desktop */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          // Mobile: bottom sheet
          "fixed bottom-0 left-0 right-0 z-50",
          "max-h-[90vh] overflow-y-auto",
          "bg-white rounded-t-3xl",
          "animate-slide-up",
          // Desktop: centered modal
          "md:bottom-auto md:left-1/2 md:top-1/2 md:right-auto",
          "md:-translate-x-1/2 md:-translate-y-1/2",
          "md:rounded-2xl md:max-w-lg md:w-full",
          "md:max-h-[85vh]",
          "md:animate-scale-in",
          "shadow-2xl",
          className
        )}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        {/* Drag handle (mobile only) */}
        <div className="md:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-cream-300" />
        </div>

        {/* Header */}
        {title && (
          <div className="sticky top-0 z-10 bg-white px-6 py-4 flex items-center justify-between border-b border-cream-200">
            <h2 className="text-lg font-display text-curtain-900">{title}</h2>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-clay-400 hover:text-curtain-900 hover:bg-cream-100 transition"
              aria-label="Close"
            >
              <X className="w-5 h-5" weight="bold" />
            </button>
          </div>
        )}

        {/* Content */}
        <div className="px-6 py-6">{children}</div>
      </div>
    </div>,
    portalTarget
  );
}
