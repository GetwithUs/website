"use client";

import { useEffect, useState } from "react";

/** The first of these anywhere on the page lets the 3D load (docs/build-final-plan.md, decision 6). */
const INTENT = ["scroll", "wheel", "pointermove", "pointerdown", "keydown", "touchstart"] as const;

/**
 * Phones and tablets: narrower than 48rem (768 px) or touch first, written
 * exactly as Tailwind's max-md and pointer-coarse variants compile, which
 * ClientsScene3D uses for the same line in CSS. They keep the still drawings
 * for good: three.js alone is about 180 KB gzipped, and starting a scene cost
 * phones over a second of busy main thread for a decorative picture.
 */
const STILL_ONLY_QUERY = "not all and (min-width: 48rem), (pointer: coarse)";

/**
 * True from the visitor's first scroll, pointer move or press, touch, or key
 * press anywhere on the page; until then a 3D scene shows its still drawing, so
 * nothing of it is in a page-load measurement (docs/decisions/0014). Never true
 * while the window is phone or tablet sized (STILL_ONLY_QUERY), so phones never
 * download three.js; that is checked at each interaction, so a window opened
 * narrow and then widened gets its 3D on the next one.
 */
export function useSceneIntent(): boolean {
  const [intent, setIntent] = useState(false);

  useEffect(() => {
    const stillOnly = window.matchMedia(STILL_ONLY_QUERY);
    function stop() {
      for (const name of INTENT) window.removeEventListener(name, start);
    }
    function start() {
      if (stillOnly.matches) return;
      stop();
      setIntent(true);
    }
    for (const name of INTENT) window.addEventListener(name, start, { passive: true });
    // Scrolled before this script ran: that scroll was the first interaction.
    if (window.scrollY > 0) start();
    return stop;
  }, []);

  return intent;
}
