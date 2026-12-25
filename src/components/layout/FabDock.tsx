"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Scroll steps smaller than this (momentum jitter, address-bar resizes) change nothing. */
const MIN_STEP = 8;
/**
 * Near the top of the page (where a new page starts) the buttons show again, even with focus
 * in a form, unless a form lies under them.
 */
const TOP_ZONE = 80;
/** An upward scroll this soon after the reader's own wheel, touch or key is theirs. */
const INPUT_WINDOW_MS = 250;
const READER_INPUT = ["wheel", "touchmove", "keydown"] as const;

/** True while keyboard focus is in a form (filling in /start or /contact). */
function inForm(): boolean {
  return Boolean(document.activeElement?.closest("form"));
}

/**
 * True when a form's box overlaps where the buttons rest. The rest position comes from the
 * layout box (offsetTop and friends ignore the slide-away translate). Rectangles only, so it
 * is cheap enough to run on every scroll step.
 */
function formUnder(dock: HTMLElement): boolean {
  const top = dock.offsetTop;
  const bottom = top + dock.offsetHeight;
  const left = dock.offsetLeft;
  const right = left + dock.offsetWidth;
  for (const form of Array.from(document.forms)) {
    const box = form.getBoundingClientRect();
    if (box.bottom > top && box.top < bottom && box.right > left && box.left < right) return true;
  }
  return false;
}

/**
 * Holds the floating Call and WhatsApp buttons. On phones (600 px and below, where they
 * cover the right edge of the text column) they slide away while the visitor scrolls down,
 * and come back when the visitor scrolls up themselves (a wheel, touch or key just before)
 * or reaches the top of the page. So that a tap never lands on them instead of a field or
 * choice, they go away whenever a form scrolls under where they rest (checked on every
 * scroll step, either way) or focus moves into a form, and a scroll up that a focus jump
 * caused (the brief focusing its next step's heading) or that happens while focus is in a
 * form does not bring them back. Keyboard focus on a button itself brings them back. Wider
 * screens keep them in place. `data-ready` marks the listeners as attached.
 */
export default function FabDock({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);

  useEffect(() => {
    const node = dock.current;
    let last = Math.max(0, window.scrollY);
    let lastInput = Number.NEGATIVE_INFINITY;
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      // Every step, either way: a form where the buttons rest always sends them away.
      if (node && formUnder(node)) {
        last = y;
        setAway(true);
        return;
      }
      if (Math.abs(y - last) < MIN_STEP) return;
      const down = y > last;
      last = y;
      const readerUp = !down && performance.now() - lastInput <= INPUT_WINDOW_MS;
      if (down && y > TOP_ZONE) setAway(true);
      else if (y <= TOP_ZONE || (readerUp && !inForm())) setAway(false);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const onInput = () => {
      lastInput = performance.now();
    };
    // Focus moving into a form (a field, a chip, the next step's heading) sends them away.
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("form") && !node?.contains(target)) {
        setAway(true);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    for (const type of READER_INPUT) {
      window.addEventListener(type, onInput, { passive: true, capture: true });
    }
    document.addEventListener("focusin", onFocus);
    node?.setAttribute("data-ready", "");
    return () => {
      window.removeEventListener("scroll", onScroll);
      for (const type of READER_INPUT) {
        window.removeEventListener(type, onInput, { capture: true });
      }
      document.removeEventListener("focusin", onFocus);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      ref={dock}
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
