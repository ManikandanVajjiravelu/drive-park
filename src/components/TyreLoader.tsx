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
 * stable for existing consumers/tests; `animate` drives the Turbo Roll wheel, speed
 * lines, dust and shadow. Reduced motion freezes a static illustration at -15° and
 * leaves the single sr-only status as the only announcement. Motion-safe/motion-reduce
 * CSS guards make the same preference hold before hydration.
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

/* Turbo Roll geometry — viewBox 0 0 120 120. */
const WHEEL_CX = 72;
const WHEEL_CY = 52;
const TREAD_RADIUS = 40;
const TREAD_STROKE_WIDTH = 6.5;
const TREAD_BLOCKS_FULL = 12;
const TREAD_BLOCKS_INLINE = 8;
/* 12 blocks: period 30 dash-units = dash 14 + nominal gap 16.
   8 blocks: period 45 dash-units = dash 18 + nominal gap 27. */
const TREAD_DASH_12 = 14;
const TREAD_GAP_12 = 16;
const TREAD_DASH_8 = 18;
const TREAD_GAP_8 = 27;
const RUBBER_OUTER_RADIUS = 36;
const RUBBER_INNER_RADIUS = 28;
const ALLOY_RADIUS = 28;
const CUTOUT_RADIUS = 6.5;
const CUTOUT_ORBIT = 14;
const CUTOUT_ANGLES = [-90, 30, 150] as const;
const AXLE_RADIUS = 4.5;
const SHADOW_CX = 72;
const SHADOW_CY = 100;
const SHADOW_RX = 24;
const SHADOW_RY = 4;

/* Speed lines sit fully left of the wheel's outer edge (x=28.75 at y=52):
   right end 26, lengths 22/16/10 -> left ends 4/10/16. */
const SPEED_RIGHT_X = 26;
const SPEED_HALF_HEIGHT = 2.4;
const SPEED_LINES = [
  { y: 38, length: 22, delay: 0 },
  { y: 52, length: 16, delay: 0.12 },
  { y: 66, length: 10, delay: 0.24 },
] as const;

/* Three non-overlapping cloud clusters (5 overlapping puffs total) around (38,86);
   each cluster is one compound path with a single fill + fillOpacity. */
const DUST_CLOUDS = [
  {
    key: "front",
    x: 38,
    y: 86,
    puffs: [
      { cx: 0, cy: 0, r: 4.5 },
      { cx: 4, cy: 3, r: 3.5 },
    ],
    delay: 0,
  },
  {
    key: "left",
    x: 24,
    y: 93,
    puffs: [
      { cx: -2, cy: -1, r: 4 },
      { cx: 2, cy: 1, r: 4 },
    ],
    delay: 0.25,
  },
  {
    key: "upper",
    x: 30,
    y: 81.5,
    puffs: [{ cx: 0, cy: 0, r: 4 }],
    delay: 0.5,
  },
] as const;

const STATIC_WHEEL_ANGLE = -15;

/*
 * Every animated group uses both guards: `motion-safe:` runs the animation only
 * for no-preference users (CSS-first, pre-hydration), while `motion-reduce:animate-none`
 * documents/enforces the static path defensively. After hydration the reduced-motion
 * state removes these classes entirely and locks the wheel at STATIC_WHEEL_ANGLE.
 */
const SPIN_CLASS =
  "origin-center motion-safe:animate-[tyre-turbo-spin_1.8s_linear_infinite] motion-reduce:animate-none";
const BOUNCE_CLASS =
  "motion-safe:animate-[tyre-turbo-bounce_0.8s_ease-in-out_infinite] motion-reduce:animate-none";
const SPEED_CLASS =
  "motion-safe:animate-[tyre-turbo-speed_0.65s_ease-out_infinite] motion-reduce:animate-none";
const DUST_CLASS =
  "motion-safe:animate-[tyre-turbo-dust_1.2s_ease-out_infinite] motion-reduce:animate-none";
const SHADOW_CLASS =
  "motion-safe:animate-[tyre-turbo-shadow_0.8s_ease-in-out_infinite] motion-reduce:animate-none";

const FRAME_CLASS: Record<TyreLoaderVariant, string> = {
  inline: "size-6",
  card: "size-16",
  fullscreen: "size-32 sm:size-40",
};

function circlePath(cx: number, cy: number, radius: number): string {
  const r = radius;
  return `M ${(cx + r).toFixed(3)} ${cy.toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 1 0 ${(cx - r).toFixed(3)} ${cy.toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 1 0 ${(cx + r).toFixed(3)} ${cy.toFixed(3)} Z`;
}

/** Even-odd compound alloy disc: solid violet outer circle with 3 true transparent holes. */
function alloyDiscPath(): string {
  const holes = CUTOUT_ANGLES.map((angle) => {
    const radians = (angle * Math.PI) / 180;
    return circlePath(
      Math.cos(radians) * CUTOUT_ORBIT,
      Math.sin(radians) * CUTOUT_ORBIT,
      CUTOUT_RADIUS,
    );
  });
  return [circlePath(0, 0, ALLOY_RADIUS), ...holes].join(" ");
}

/** Rubber sidewall ring only (inner radius excludes the alloy), so cutouts reveal page bg. */
function rubberRingPath(): string {
  return `${circlePath(0, 0, RUBBER_OUTER_RADIUS)} ${circlePath(0, 0, RUBBER_INNER_RADIUS)}`;
}

/** Tapered speed line: pointed left end, rounded right end, right edge exactly at SPEED_RIGHT_X. */
function speedLinePath(y: number, length: number): string {
  const left = SPEED_RIGHT_X - length;
  const capRadius = SPEED_HALF_HEIGHT;
  const capCentre = SPEED_RIGHT_X - capRadius;
  const shoulder = left + Math.min(3, length * 0.25);
  return [
    `M ${left.toFixed(2)} ${y}`,
    `Q ${shoulder.toFixed(2)} ${(y - SPEED_HALF_HEIGHT).toFixed(2)} ${capCentre.toFixed(2)} ${(y - SPEED_HALF_HEIGHT).toFixed(2)}`,
    `A ${capRadius} ${capRadius} 0 0 1 ${capCentre.toFixed(2)} ${(y + SPEED_HALF_HEIGHT).toFixed(2)}`,
    `Q ${shoulder.toFixed(2)} ${(y + SPEED_HALF_HEIGHT).toFixed(2)} ${left.toFixed(2)} ${y}`,
    "Z",
  ].join(" ");
}

/** Single compound cloud path (all puffs in one path) => one fill, no translucent double-darkening. */
function dustCloudPath(puffs: readonly { cx: number; cy: number; r: number }[]): string {
  return puffs.map((puff) => circlePath(puff.cx, puff.cy, puff.r)).join(" ");
}

/**
 * USOP-003B.1 Turbo Roll: chunky cartoon tyre with separated pill tread blocks, a solid
 * violet alloy disc with three true even-odd cutouts, a contrasting axle cap, three
 * tapered speed lines, compound-path lavender dust clouds and a pulsing ground shadow.
 *
 * Decorative SVG is aria-hidden; the only text is the single sr-only status span.
 * All colour comes from --primary, --primary-foreground and --foreground; there are no
 * raw hex colours, gradients, filters, blur, SVG gradient definitions or generated IDs.
 */
export function TyreLoader({
  variant = "inline",
  status = TYRE_LOADER_STATUS,
  className,
}: TyreLoaderProps) {
  const reducedMotion = usePrefersReducedMotion();
  const motion = tyreLoaderMotion(reducedMotion);
  const inline = variant === "inline";
  const fullscreen = variant === "fullscreen";
  const treadDasharray = inline
    ? `${TREAD_DASH_8} ${TREAD_GAP_8}`
    : `${TREAD_DASH_12} ${TREAD_GAP_12}`;
  const treadBlocks = inline ? TREAD_BLOCKS_INLINE : TREAD_BLOCKS_FULL;

  return (
    <div
      className={cn(
        fullscreen
          ? "fixed inset-0 z-50 grid place-items-center"
          : cn("inline-flex shrink-0 items-center justify-center", FRAME_CLASS[variant]),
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
      <div
        className={cn("relative", fullscreen ? FRAME_CLASS.fullscreen : "size-full")}
        aria-hidden="true"
        data-part="stage"
      >
        <svg viewBox="0 0 120 120" className="block size-full" aria-hidden="true" focusable="false">
          {/* Speed lines — behind the wheel, fully visible left of its outer edge */}
          {!inline &&
            SPEED_LINES.map((line, index) => (
              <path
                key={line.y}
                data-part={`speed-line-${index + 1}`}
                d={speedLinePath(line.y, line.length)}
                fill="var(--primary)"
                className={motion.animate ? SPEED_CLASS : undefined}
                style={motion.animate ? { animationDelay: `${line.delay}s` } : undefined}
              />
            ))}

          {/* Ground shadow directly beneath the tyre */}
          <g transform={`translate(${SHADOW_CX} ${SHADOW_CY})`}>
            <ellipse
              data-part="ground-shadow"
              rx={SHADOW_RX}
              ry={SHADOW_RY}
              fill="var(--primary)"
              className={cn("opacity-[0.34]", motion.animate ? SHADOW_CLASS : undefined)}
              style={{ transformBox: "fill-box", transformOrigin: "center" }}
            />
          </g>

          {/* Dust clouds — compound paths, single fill, behind the wheel */}
          {!inline &&
            DUST_CLOUDS.map((cloud) => (
              <g key={cloud.key} transform={`translate(${cloud.x} ${cloud.y})`}>
                <g
                  data-part={`dust-${cloud.key}`}
                  data-cloud-puffs={cloud.puffs.length}
                  className={motion.animate ? DUST_CLASS : undefined}
                  style={
                    motion.animate
                      ? {
                          animationDelay: `${cloud.delay}s`,
                          transformBox: "fill-box",
                          transformOrigin: "center",
                        }
                      : { transformBox: "fill-box", transformOrigin: "center" }
                  }
                >
                  <path
                    d={dustCloudPath(cloud.puffs)}
                    fill="var(--primary)"
                    fillOpacity="0.4"
                    fillRule="nonzero"
                  />
                </g>
              </g>
            ))}

          {/* Wheel: centred on (72,52); bounce wraps spin; static angle when reduced */}
          <g transform={`translate(${WHEEL_CX} ${WHEEL_CY})`}>
            <g className={motion.animate ? BOUNCE_CLASS : undefined}>
              <g
                data-part="wheel"
                className={motion.animate ? SPIN_CLASS : undefined}
                transform={motion.animate ? undefined : `rotate(${STATIC_WHEEL_ANGLE})`}
                style={{ transformBox: "fill-box", transformOrigin: "center" }}
              >
                {/* Rubber mass ring (empty centre lets cutouts reveal page background) */}
                <path
                  data-part="rubber-mass"
                  d={rubberRingPath()}
                  fill="var(--foreground)"
                  fillOpacity="0.16"
                  fillRule="evenodd"
                />
                <circle
                  data-part="rubber-rim"
                  r={RUBBER_OUTER_RADIUS}
                  fill="none"
                  stroke="var(--foreground)"
                  strokeOpacity="0.32"
                  strokeWidth="1.5"
                />
                <circle
                  data-part="sidewall-definition"
                  r="32"
                  fill="none"
                  stroke="var(--foreground)"
                  strokeOpacity="0.18"
                  strokeWidth="1"
                />

                {/* Segmented pill treads: 12 blocks (full) / 8 blocks (inline), dash gaps computed */}
                <circle
                  data-part="tread-blocks"
                  data-blocks={treadBlocks}
                  r={TREAD_RADIUS}
                  fill="none"
                  pathLength={360}
                  stroke="var(--foreground)"
                  strokeWidth={TREAD_STROKE_WIDTH}
                  strokeLinecap="round"
                  strokeDasharray={treadDasharray}
                />

                {/* Solid even-odd alloy disc with three true transparent cutouts */}
                <path
                  data-part="alloy-disc"
                  d={alloyDiscPath()}
                  fill="var(--primary)"
                  fillRule="evenodd"
                />

                {/* Axle cap: contrasting dot + thin foreground ring */}
                <circle
                  data-part="axle-cap"
                  r={AXLE_RADIUS}
                  fill="var(--primary-foreground)"
                  stroke="var(--foreground)"
                  strokeOpacity="0.45"
                  strokeWidth="1.5"
                />
              </g>
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}

export default TyreLoader;
