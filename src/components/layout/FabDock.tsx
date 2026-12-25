"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Scroll steps smaller than this (momentum jitter, address-bar resizes) change nothing. */
const MIN_STEP = 8;
/** Near the top of the page the buttons always show (a new page starts there). */
const TOP_ZONE = 80;
/** An upward scroll this soon after the reader's own wheel, touch or key is theirs. */
const INPUT_WINDOW_MS = 250;
const READER_INPUT = ["wheel", "touchmove", "keydown"] as const;

/** True while keyboard focus is in a form (filling in /start or /contact). */
function inForm(): boolean {
  return Boolean(document.activeElement?.closest("form"));
}

/**
 * True when part of a form lies where the buttons rest. Measured from the layout box
 * (offsetTop and friends ignore the slide-away translate), at a few points over each button.
 */
function formUnder(dock: HTMLElement): boolean {
  for (const button of Array.from(dock.children) as HTMLElement[]) {
    const top = dock.offsetTop + button.offsetTop;
    const left = dock.offsetLeft + button.offsetLeft;
    for (const fx of [0.2, 0.5, 0.8]) {
      for (const fy of [0.2, 0.5, 0.8]) {
        const x = left + button.offsetWidth * fx;
        const y = top + button.offsetHeight * fy;
        const hit = document
          .elementsFromPoint(x, y)
          .some((element) => !dock.contains(element) && element.closest("form"));
        if (hit) return true;
      }
    }
  }
  return false;
}

/**
 * Holds the floating Call and WhatsApp buttons. On phones (600 px and below, where they
 * cover the right edge of the text column) they slide away while the visitor scrolls down,
 * and come back when the visitor scrolls up themselves (a wheel, touch or key just before),
 * or reaches the top of the page. They stay away, so a tap never lands on them instead of a
 * field or choice, after a scroll up that a focus jump caused (the brief focusing its next
 * step's heading), while focus is in a form, and while a form lies where they would rest.
 * Keyboard focus on a button itself brings them back. Wider screens keep them in place.
 * `data-ready` marks the listeners as attached.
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
      if (Math.abs(y - last) < MIN_STEP) return;
      const down = y > last;
      last = y;
      const readerUp = !down && performance.now() - lastInput <= INPUT_WINDOW_MS;
      if (down && y > TOP_ZONE) setAway(true);
      else if ((y <= TOP_ZONE || readerUp) && !inForm() && !(node && formUnder(node))) {
        setAway(false);
      }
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
