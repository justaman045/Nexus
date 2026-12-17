"use client";

import Lenis from "lenis";
import { useEffect } from "react";

const smoothScrollOptions = {
  anchors: { duration: 1.1, offset: -80 },
  duration: 1.1,
  lerp: 0.1,
  respectReducedMotion: true,
  smoothWheel: true,
  stopInertiaOnNavigate: true,
};

/**
 * Adds eased wheel scrolling to the document while leaving native scrolling
 * available for nested scroll containers and reduced-motion preferences.
 */
export default function SmoothScroll() {
  useEffect(() => {
    const lenis = new Lenis(smoothScrollOptions);
    let frameId = 0;

    const raf = (time: number) => {
      lenis.raf(time);
      frameId = window.requestAnimationFrame(raf);
    };

    frameId = window.requestAnimationFrame(raf);

    return () => {
      window.cancelAnimationFrame(frameId);
      lenis.destroy();
    };
  }, []);

  return null;
}
