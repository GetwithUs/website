"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useOnScreen } from "@/components/motion/useOnScreen";
import { useSceneIntent } from "@/components/three/hooks/useSceneIntent";
import SceneErrorBoundary from "@/components/three/SceneErrorBoundary";
import { clientInitials } from "@/features/clients/initials";
import { useReducedMotion } from "@/hooks/useReducedMotion";

type ClientSceneCard = {
  name: string;
  slug: string;
  logoUrl: string | null;
};

const ClientsRing = dynamic(() => import("@/components/three/models/ClientsRing"), {
  ssr: false,
});

/** Probe WebGL2 (same check as useQuality, but isolated for this component). */
function hasWebGL2(): boolean {
  try {
    const cv = document.createElement("canvas");
    cv.width = 1;
    cv.height = 1;
    return cv.getContext("webgl2") !== null;
  } catch {
    return false;
  }
}

/**
 * A ring of fewer cards than this reads as an empty dark box (one card drifting in 520 px),
 * so below it the plain cards stand in for the scene.
 */
const MIN_RING_CLIENTS = 4;

/**
 * The plain cards: shown instead of the ring while there are too few clients for one, and
 * when WebGL is unavailable or the scene errors. `hidden`: inside the scene's aria-hidden
 * box, where the screen-reader list already links every client, so the cards take no focus.
 */
function SceneFallback({
  clients,
  hidden = false,
}: {
  clients: ClientSceneCard[];
  hidden?: boolean;
}) {
  return (
    <ul
      className="flex flex-wrap justify-center gap-3"
      aria-label={hidden ? undefined : "Client list"}
    >
      {clients.map((c) => (
        <li key={c.slug} className="w-[calc(50%-0.375rem)] sm:w-44">
          <Link
            href={`/clients/${c.slug}`}
            tabIndex={hidden ? -1 : undefined}
            className="flex h-full flex-col items-center gap-2 rounded-card border border-white/10 bg-white/5 p-4 text-center text-sm font-semibold text-white transition-colors hover:bg-white/10"
          >
            {c.logoUrl ? (
              <div className="relative h-10 w-24">
                <Image
                  src={c.logoUrl}
                  alt=""
                  fill
                  unoptimized
                  className="object-contain opacity-80"
                />
              </div>
            ) : (
              <span
                aria-hidden="true"
                className="grid h-10 w-10 place-items-center rounded-full bg-[#0e7c86] text-xs font-bold text-white"
              >
                {clientInitials(c.name)}
              </span>
            )}
            {c.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

type ClientsScene3DProps = {
  clients: ClientSceneCard[];
  size?: "default" | "large";
  intensity?: number;
  interactive?: boolean;
};

/**
 * Lazy-loading wrapper for the 3D clients ring.
 *
 * Rendering lifecycle (matches WebGLModel's pattern):
 *  1. The plain cards show in the scene's box until the ring is live, the
 *     way WebGLModel shows its still drawing.
 *  2. The WebGL probe runs only after the visitor's first scroll, pointer
 *     move, or key press (useSceneIntent) and once the section is near the
 *     viewport (IntersectionObserver + 300 px rootMargin). This keeps the GPU
 *     process and three.js out of the initial page load.
 *  3. Once near AND probed, the Canvas is mounted.
 *  4. If WebGL is unavailable or the context is lost, the cards stay
 *     permanently. Phones and tablets never get past step 1 (useSceneIntent).
 */
export default function ClientsScene3D({
  clients,
  size = "default",
  intensity: _intensity = 1,
  interactive: _interactive = true,
}: ClientsScene3DProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);

  // "near" becomes true once the section is 300 px from the viewport
  const [near, setNear] = useState(false);

  // "canRender3D" is null while undecided, true if WebGL2 is available, false otherwise.
  const [canRender3D, setCanRender3D] = useState<boolean | null>(null);

  // The cards' box height just before the ring replaces them (0 until then).
  const [cardsBoxHeight, setCardsBoxHeight] = useState(0);

  // Pause rendering when off-screen or tab hidden (shared hook).
  const onScreen = useOnScreen(wrapperRef, { threshold: 0, rootMargin: "0px" });

  const reduce = useReducedMotion();
  const intent = useSceneIntent();

  // Set up the near-viewport observer once.
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setNear(true);
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Probe WebGL asynchronously once the visitor has interacted and the section is near
  useEffect(() => {
    if (intent && near && canRender3D === null) {
      const supported = hasWebGL2();
      requestAnimationFrame(() => {
        setCardsBoxHeight(wrapperRef.current?.offsetHeight ?? 0);
        setCanRender3D(supported);
      });
    }
  }, [intent, near, canRender3D]);

  const shouldRender = canRender3D === true && clients.length > 0;

  // The cards' height only matters for the switch. Once the window is resized to another width
  // (which reflows the cards anyway) the box fits the ring again; a height-only resize, such as
  // a toolbar shown or hidden, leaves it alone so nothing below jumps.
  useEffect(() => {
    if (!shouldRender || !cardsBoxHeight) return;
    const width = window.innerWidth;
    const forget = () => {
      if (window.innerWidth !== width) setCardsBoxHeight(0);
    };
    window.addEventListener("resize", forget);
    return () => window.removeEventListener("resize", forget);
  }, [shouldRender, cardsBoxHeight]);

  const height = size === "large" ? "h-[520px]" : "h-[380px]";
  // Until the ring is live the cards set the height: at least the ring's height on desktops,
  // and their own on phones and tablets, which never get the ring (STILL_ONLY_QUERY in
  // useSceneIntent, here in CSS). The ring then sits at its own height and the box's width,
  // centred in a box that keeps the cards' height when they were taller, so the page below
  // never moves when it comes in and the ring is never stretched (its canvas fills its own
  // box; min-w-0 lets that box, a grid item, shrink with the window instead of clipping).
  const cardsHeight = `grid place-items-center ${size === "large" ? "min-h-[520px]" : "min-h-[380px]"} max-md:min-h-0 pointer-coarse:min-h-0`;
  const active = onScreen && !reduce;

  // Too few clients for a ring: the cards, at their own height, and three.js is never loaded.
  if (clients.length < MIN_RING_CLIENTS) return <SceneFallback clients={clients} />;

  return (
    <div className="relative">
      {/* Keyboard-accessible hidden list (always rendered) */}
      <ul className="sr-only" aria-label="Client list">
        {clients.map((c) => (
          <li key={c.slug}>
            <a href={`/clients/${c.slug}`}>{c.name}</a>
          </li>
        ))}
      </ul>

      {/* 3D scene or fallback */}
      <div
        ref={wrapperRef}
        className={`${shouldRender ? "grid place-items-center" : cardsHeight} w-full overflow-hidden rounded-card`}
        aria-hidden="true"
        style={{
          touchAction: "pan-y",
          ...(shouldRender && cardsBoxHeight ? { minHeight: cardsBoxHeight } : null),
        }}
      >
        {shouldRender ? (
          <div className={`${height} w-full min-w-0`}>
            <SceneErrorBoundary>
              <ClientsRing
                clients={clients}
                size={size}
                active={active}
                still={reduce}
                onContextLost={() => setCanRender3D(false)}
              />
            </SceneErrorBoundary>
          </div>
        ) : (
          /* The cards until the ring is live, and for good without WebGL or on phones */
          <SceneFallback clients={clients} hidden />
        )}
      </div>
    </div>
  );
}
