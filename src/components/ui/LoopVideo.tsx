"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useOnScreen } from "@/components/motion/useOnScreen";
import { useReducedMotion } from "@/hooks/useReducedMotion";

/**
 * A short decorative animation in a rounded card with the site's shadow: a
 * muted, looping video over its poster frame. The poster is a lazy-loaded
 * image, so it is what the page shows first, without JavaScript, and for good
 * under reduced motion (docs/design.md, Reduced motion gets a calm site). The
 * video is only added, and only downloads, once the card comes on screen with
 * motion allowed, and it pauses off screen or in a background tab. Always
 * aria-hidden: these illustrate the text around them and carry nothing of
 * their own. (They were GIFs of 0.3 to 1.9 MB; the video is about a tenth.)
 */
export default function LoopVideo({
  src,
  poster,
  width,
  height,
  caption,
  className,
}: {
  /** An MP4 (H.264) in public/animations. */
  src: string;
  /** A still frame of the same size, shown until the video plays. */
  poster: string;
  width: number;
  height: number;
  /** Optional label shown below the video in muted small text. */
  caption?: string;
  className?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const onScreen = useOnScreen(frame, { threshold: 0 });
  const reduce = useReducedMotion();
  // Once added the video stays, so scrolling back does not download it again.
  const [added, setAdded] = useState(false);
  if (onScreen && !reduce && !added) setAdded(true);
  const show = added && !reduce;

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (!onScreen) {
      element.pause();
      return;
    }
    // Muted is what lets it play without a tap; React sets it as a property, so set it here too.
    element.muted = true;
    element.play().catch(() => {
      // Autoplay refused (a data saver or low-power mode): the poster stays.
    });
  }, [onScreen, show]);

  return (
    <figure aria-hidden="true" className={className}>
      <div
        ref={frame}
        className="relative overflow-hidden rounded-[18px] border border-line shadow-soft"
      >
        <Image
          src={poster}
          alt=""
          width={width}
          height={height}
          unoptimized
          className="block h-auto w-full"
        />
        {show ? (
          <video
            ref={video}
            src={src}
            poster={poster}
            width={width}
            height={height}
            muted
            loop
            playsInline
            preload="auto"
            disablePictureInPicture
            disableRemotePlayback
            // iOS in Low Power Mode may draw a play button over a muted inline video.
            className="absolute inset-0 size-full [&::-webkit-media-controls-start-playback-button]:hidden"
          />
        ) : null}
      </div>
      {caption ? (
        <figcaption className="mt-2.5 text-center text-xs font-semibold text-muted">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}
