"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Scroll steps smaller than this (momentum jitter, address-bar resizes) change nothing. */
const MIN_STEP = 8;
/** Near the top of the page the buttons always show. */
const TOP_ZONE = 80;

/**
 * Holds the floating Call and WhatsApp buttons. On phones (600 px and below, where they
 * cover the right edge of the text column) they slide away while the visitor scrolls down,
 * reading or filling in a form beneath them, and come back on any scroll up. Keyboard focus
 * inside brings them back too. Wider screens keep them in place.
 */
export default function FabDock({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const [away, setAway] = useState(false);

  useEffect(() => {
    let last = Math.max(0, window.scrollY);
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      if (Math.abs(y - last) < MIN_STEP) return;
      setAway(y > last && y > TOP_ZONE);
      last = y;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      data-away={away ? "" : undefined}
      className={cn(
        "transition-[translate,opacity] duration-300 ease-out max-[600px]:data-away:pointer-events-none max-[600px]:data-away:translate-y-[calc(100%+40px)] max-[600px]:data-away:opacity-0 max-[600px]:data-away:focus-within:pointer-events-auto max-[600px]:data-away:focus-within:translate-y-0 max-[600px]:data-away:focus-within:opacity-100",
        className,
      )}
    >
      {children}
    </div>
  );
}
