"use client";

import { useEffect, useState } from "react";

/** The first of these anywhere on the page lets the 3D load (docs/build-final-plan.md, decision 6). */
const INTENT = ["scroll", "wheel", "pointermove", "pointerdown", "keydown", "touchstart"] as const;

/**
 * Phones and tablets: narrower than 768 px or touch first (the same line
 * useQuality draws for "mobile"). They keep the still drawings for good:
 * three.js alone is about 180 KB gzipped, and starting a scene cost phones
 * over a second of busy main thread for a decorative picture.
 */
export const STILL_ONLY_QUERY = "(max-width: 767px), (pointer: coarse)";

/**
 * True from the visitor's first scroll, pointer move or press, touch, or key
 * press anywhere on the page; until then a 3D scene shows its still drawing, so
 * nothing of it is in a page-load measurement (docs/decisions/0014). Never true
 * on phones and tablets (STILL_ONLY_QUERY), so they never download three.js.
 */
export function useSceneIntent(): boolean {
  const [intent, setIntent] = useState(false);

  useEffect(() => {
    if (window.matchMedia(STILL_ONLY_QUERY).matches) return;
    function stop() {
      for (const name of INTENT) window.removeEventListener(name, start);
    }
    function start() {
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
