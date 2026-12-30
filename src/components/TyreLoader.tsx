/* eslint-disable react-refresh/only-export-components -- pure motion helper/constants are exported for the reduced-motion unit test and stay colocated with the loader. */
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** The three approved loader contexts. */
export const TYRE_LOADER_VARIANTS = ["inline", "card", "fullscreen"] as const;
export type TyreLoaderVariant = (typeof TYRE_LOADER_VARIANTS)[number];

/** Only ever rendered inside the sr-only status element — never as visible text. */
export const TYRE_LOADER_STATUS = "Loading parking spaces";

export type TyreLoaderMotion = {
  animate: boolean;
  bounce: boolean;
  dust: "drift" | "static";
  reducedMotion: boolean;
};

/**
 * Pure motion contract used by the component and unit tests. The return shape is kept
 * stable for existing consumers/tests; `animate` drives the premium wheel, road and
 * shadow motion. Reduced motion leaves a static wheel angle and static dashes/shadow
 * while the single sr-only status still announces loading. CSS `motion-safe:` and
 * `motion-reduce:` guards make the same preference hold before hydration.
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

const SPOKE_ANGLES = [0, 72, 144, 216, 288] as const;
const LANE_DASH = 12;
const LANE_GAP = 12;
/** A single dash period. `tyre-premium-lane` translates by exactly this distance. */
const LANE_PERIOD = LANE_DASH + LANE_GAP;
const STATIC_WHEEL_ANGLE = -14;

/*
 * All motion is opt-in only under `prefers-reduced-motion: no-preference` via
 * `motion-safe:`. The matching `motion-reduce:animate-none` guard is kept for
 * clarity/defensive Tailwind output; no animation runs before hydration for reduced
 * motion. Post-hydration the matchMedia state removes these classes and locks the
 * wheel at STATIC_WHEEL_ANGLE.
 */
const SPIN_CLASS =
  "origin-center motion-safe:animate-[tyre-premium-spin_2.4s_linear_infinite] motion-reduce:animate-none";
const BOB_CLASS =
  "motion-safe:animate-[tyre-premium-bob_1.4s_ease-in-out_infinite] motion-reduce:animate-none";
const LANE_CLASS =
  "motion-safe:animate-[tyre-premium-lane_0.9s_linear_infinite] motion-reduce:animate-none";
const SHADOW_CLASS =
  "motion-safe:animate-[tyre-premium-shadow_1.6s_ease-in-out_infinite] motion-reduce:animate-none";

/**
 * Premium automotive tyre loader: crisp segmented pill treads, layered sidewall ring,
 * five-spoke alloy rim, static violet caliper accent, violet hub with specular highlight,
 * a horizontal road track with moving lane dashes and a pulsing ground shadow.
 *
 * Decorative SVG is `aria-hidden`; the only text is the single sr-only status span.
 * All colour comes from the six approved CSS variables, with no raw hex and no SVG
 * gradient definitions/IDs, so simultaneous card and fullscreen instances cannot collide.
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
        <svg
          viewBox="0 0 184 156"
          className="block h-full w-full"
          aria-hidden="true"
          focusable="false"
        >
          {/* Ground shadow pulse */}
          <g transform="translate(92 142)">
            <ellipse
              data-part="ground-shadow"
              rx="48"
              ry="4.5"
              fill="var(--foreground)"
              opacity="0.18"
              className={motion.animate ? SHADOW_CLASS : undefined}
            />
          </g>

          {/* Horizontal road track + one-period looping lane dashes */}
          <g data-part="road-track">
            <rect x="6" y="126" width="172" height="8" rx="4" fill="var(--border)" />
            <rect x="8" y="128" width="168" height="4" rx="2" fill="var(--muted)" />
          </g>
          <g
            data-part="lane-dashes"
            data-lane-period={LANE_PERIOD}
            className={motion.animate ? LANE_CLASS : undefined}
          >
            <line
              x1="8"
              y1="130"
              x2="200"
              y2="130"
              stroke="var(--primary)"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={`${LANE_DASH} ${LANE_GAP}`}
            />
          </g>

          {/* Wheel: outer translate fixes the hub centre; bob wraps the whole wheel */}
          <g transform="translate(92 60)">
            <g className={motion.animate ? BOB_CLASS : undefined}>
              <g
                data-part="wheel"
                className={motion.animate ? SPIN_CLASS : undefined}
                transform={motion.animate ? undefined : `rotate(${STATIC_WHEEL_ANGLE})`}
                style={{ transformBox: "fill-box", transformOrigin: "center" }}
              >
                {/* Sidewall depth ring */}
                <circle data-part="sidewall" r="46" fill="var(--foreground)" />
                <circle r="40" fill="none" stroke="var(--muted)" strokeWidth="8" opacity="0.95" />
                <circle
                  r="35.5"
                  fill="none"
                  stroke="var(--border)"
                  strokeWidth="1.5"
                  opacity="0.9"
                />

                {/* Crisp segmented pill treads (18 pills around a 360-unit path) */}
                <circle
                  data-part="tread-pills"
                  r="46"
                  fill="none"
                  pathLength={360}
                  stroke="var(--card)"
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray="10 10"
                />

                {/* Alloy rim base + brake disc */}
                <circle r="31" fill="var(--card)" stroke="var(--border)" strokeWidth="2.5" />
                <circle r="24" fill="none" stroke="var(--muted)" strokeWidth="1.5" opacity="0.8" />

                {/* Five-spoke alloy rim */}
                <g data-part="alloy-spokes">
                  {SPOKE_ANGLES.map((angle) => (
                    <g key={angle} transform={`rotate(${angle})`}>
                      <rect
                        x="1"
                        y="-4"
                        width="29"
                        height="8"
                        rx="4"
                        fill="var(--card)"
                        stroke="var(--border)"
                        strokeWidth="1.6"
                      />
                      <rect
                        x="4"
                        y="-2"
                        width="22"
                        height="1.6"
                        rx="0.8"
                        fill="var(--primary-foreground)"
                        opacity="0.55"
                      />
                    </g>
                  ))}
                </g>

                {/* Violet hub base (specular highlight is a static overlay below) */}
                <g data-part="hub">
                  <circle r="12.5" fill="var(--primary)" stroke="var(--border)" strokeWidth="2" />
                  <circle
                    r="7"
                    fill="none"
                    stroke="var(--primary-foreground)"
                    strokeWidth="1.4"
                    opacity="0.45"
                  />
                </g>
              </g>

              {/* Static overlays: do not spin with the wheel */}
              <g data-part="caliper" transform="rotate(28)">
                <rect
                  x="25"
                  y="-8"
                  width="14"
                  height="16"
                  rx="5"
                  fill="var(--primary)"
                  stroke="var(--border)"
                  strokeWidth="1.5"
                />
                <rect
                  x="28"
                  y="-5"
                  width="3"
                  height="10"
                  rx="1.5"
                  fill="var(--primary-foreground)"
                  opacity="0.7"
                />
              </g>
              <ellipse
                data-part="hub-specular"
                cx="-4"
                cy="-4.5"
                rx="4"
                ry="2.4"
                fill="var(--primary-foreground)"
                opacity="0.9"
                transform="rotate(-25 -4 -4.5)"
              />
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}

export default TyreLoader;
