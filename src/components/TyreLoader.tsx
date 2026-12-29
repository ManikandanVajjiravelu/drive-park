/* eslint-disable react-refresh/only-export-components -- pure motion helper/constants are exported for the reduced-motion unit test and stay colocated with the loader. */
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** The three approved loader contexts. */
export const TYRE_LOADER_VARIANTS = ["inline", "card", "fullscreen"] as const;
export type TyreLoaderVariant = (typeof TYRE_LOADER_VARIANTS)[number];

/** Only ever rendered inside the sr-only status element â€” never as visible text. */
export const TYRE_LOADER_STATUS = "Loading parking spaces";

export type TyreLoaderMotion = {
  animate: boolean;
  bounce: boolean;
  dust: "drift" | "static";
  reducedMotion: boolean;
};

/**
 * Pure motion contract used by the component and unit tests.
 * Reduced motion keeps the tyre and dust as a static illustration and leaves only the
 * sr-only status announcement. CSS also guards the animation with a media query so the
 * preference is respected before hydration and when JavaScript cannot observe it.
 */
export function tyreLoaderMotion(reducedMotion: boolean): TyreLoaderMotion {
  if (reducedMotion) {
    return { animate: false, bounce: false, dust: "static", reducedMotion: true };
  }
  return { animate: true, bounce: true, dust: "drift", reducedMotion: false };
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return reduced;
}

export type TyreLoaderProps = {
  variant?: TyreLoaderVariant;
  /** Optional context for the sr-only status; never displayed visually. */
  status?: string;
  className?: string;
};

/**
 * Cartoon tyre loader: dark rounded rubber, violet rim, lavender dust puffs.
 * Visual shapes are purely decorative (`aria-hidden`); the only text is the sr-only
 * status. Inline, card and fullscreen share the same tyre so the motion stays consistent.
 */
export function TyreLoader({
  variant = "inline",
  status = TYRE_LOADER_STATUS,
  className,
}: TyreLoaderProps) {
  const reducedMotion = usePrefersReducedMotion();
  const motion = tyreLoaderMotion(reducedMotion);

  return (
    <div
      className={cn(
        "tyre-loader",
        `tyre-loader--${variant}`,
        motion.animate ? "tyre-loader--animated" : "tyre-loader--static",
        className,
      )}
      data-variant={variant}
      data-motion={motion.animate ? "animated" : "static"}
      data-dust={motion.dust}
      data-reduced-motion={reducedMotion ? "true" : "false"}
    >
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
      <div className="tyre-loader-stage" aria-hidden="true">
        <span className="tyre-dust tyre-dust--1" />
        <span className="tyre-dust tyre-dust--2" />
        <span className="tyre-dust tyre-dust--3" />
        <div className="tyre-loader-tyre">
          <span className="tyre-loader-tread" />
          <div className="tyre-loader-rim">
            <span className="tyre-loader-spoke tyre-loader-spoke--1" />
            <span className="tyre-loader-spoke tyre-loader-spoke--2" />
            <span className="tyre-loader-spoke tyre-loader-spoke--3" />
            <span className="tyre-loader-hub" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default TyreLoader;
