import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { ChevronsRight, Loader2 } from "lucide-react";
import {
  SLIDE_CONFIRM_THRESHOLD,
  SLIDE_HANDLE_FALLBACK_PX,
  clamp01,
  shouldConfirm,
  slideProgress,
  slideValueText,
} from "@/lib/slide-to-confirm";

export type SlideToConfirmProps = {
  /** Accessible name of the slider, e.g. "Slide to end session". */
  label: string;
  /** Small text inside the track. */
  hint?: string;
  /** Visible one-tap fallback label (screen readers and users who cannot drag). */
  fallbackLabel?: string;
  /** Called once per completed slide. A rejected promise re-arms the control. */
  onConfirm: () => void | Promise<void>;
  /** One-tap path; defaults to `onConfirm`. */
  onFallback?: () => void | Promise<void>;
  /** External lock: the action is not available right now. */
  disabled?: boolean;
  /** The action is in flight. Cleared by the parent when it settles. */
  busy?: boolean;
  className?: string;
};

type Metrics = { left: number; width: number; handleWidth: number };

const KEY_STEP = 0.1;

/**
 * Slide-to-confirm control for destructive actions.
 *
 * The handle is a real slider: drag it with a pointer (pointer capture keeps the gesture
 * alive outside the component), or drive it from the keyboard — ArrowRight grows it and
 * auto-confirms at the end, Enter/Space confirm outright. A visible fallback button
 * exists because a drag gesture alone is not accessible. The control fires at most once
 * until the parent clears `busy`/`disabled` or unmounts it.
 */
export function SlideToConfirm({
  label,
  hint,
  fallbackLabel = "End session without sliding",
  onConfirm,
  onFallback,
  disabled = false,
  busy = false,
  className,
}: SlideToConfirmProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const lockedRef = useRef(false);
  const metricsRef = useRef<Metrics>({
    left: 0,
    width: 0,
    handleWidth: SLIDE_HANDLE_FALLBACK_PX,
  });

  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [travel, setTravel] = useState(0);
  const hintId = useId();

  const interactive = !disabled && !busy;

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const handleWidth = handleRef.current?.offsetWidth || SLIDE_HANDLE_FALLBACK_PX;
    metricsRef.current = { left: rect.left, width: rect.width, handleWidth };
    setTravel(Math.max(0, rect.width - handleWidth));
  }, []);

  useEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined" || !trackRef.current) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(trackRef.current);
    return () => observer.disconnect();
  }, [measure]);

  // Re-arm once the parent's request settles; a successful end usually unmounts the row.
  useEffect(() => {
    if (busy || disabled || !lockedRef.current) return;
    lockedRef.current = false;
    setProgress(0);
  }, [busy, disabled]);

  useEffect(
    () => () => {
      draggingRef.current = false;
    },
    [],
  );

  const run = useCallback((action: () => void | Promise<void>) => {
    if (lockedRef.current) return;
    lockedRef.current = true;
    setProgress(1);
    let result: void | Promise<void>;
    try {
      result = action();
    } catch {
      lockedRef.current = false;
      setProgress(0);
      return;
    }
    Promise.resolve(result).catch(() => {
      lockedRef.current = false;
      setProgress(0);
    });
  }, []);

  const confirm = useCallback(() => {
    if (!interactive) return;
    run(onConfirm);
  }, [interactive, onConfirm, run]);

  const fallback = useCallback(() => {
    if (!interactive) return;
    run(onFallback ?? onConfirm);
  }, [interactive, onConfirm, onFallback, run]);

  const updateFromClientX = useCallback((clientX: number) => {
    const { left, width, handleWidth } = metricsRef.current;
    setProgress(slideProgress(clientX, { left, width }, handleWidth));
  }, []);

  const release = useCallback(
    (clientX: number) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setDragging(false);
      const { left, width, handleWidth } = metricsRef.current;
      if (shouldConfirm(slideProgress(clientX, { left, width }, handleWidth))) {
        run(onConfirm);
      } else {
        // Released early: snap back. A half-armed control must never linger.
        setProgress(0);
      }
    },
    [onConfirm, run],
  );

  /** Cancelled or lost capture before a release is never a confirmation. */
  const abortDrag = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    setProgress(0);
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    measure();
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    setDragging(true);
    updateFromClientX(event.clientX);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClientX(event.clientX);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    release(event.clientX);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      // Clearing the capture fires lostpointercapture; `dragging` is already false so it
      // is ignored there instead of resetting a confirmed slide.
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!interactive) return;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp": {
        event.preventDefault();
        if (lockedRef.current) return;
        const next = clamp01(progress + KEY_STEP);
        setProgress(next);
        // Reaching the end with the keyboard is the same deliberate act as a full slide.
        if (shouldConfirm(next)) run(onConfirm);
        return;
      }
      case "ArrowLeft":
      case "ArrowDown":
        event.preventDefault();
        setProgress(clamp01(progress - KEY_STEP));
        return;
      case "Home":
        event.preventDefault();
        setProgress(0);
        return;
      case "End":
        event.preventDefault();
        setProgress(1);
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        confirm();
        return;
      default:
    }
  };

  const percent = Math.round(clamp01(progress) * 100);
  const armed = shouldConfirm(progress);

  return (
    <div className={className}>
      <div
        ref={trackRef}
        className="relative h-14 w-full select-none overflow-hidden rounded-full bg-destructive text-destructive-foreground"
        style={{ touchAction: "none" }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 grid place-items-center px-16 text-center text-[11px] font-semibold opacity-90"
        >
          {busy ? "Ending…" : (hint ?? "Slide to the end")}
        </div>
        <div
          ref={handleRef}
          role="slider"
          tabIndex={interactive ? 0 : -1}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={slideValueText(progress, label)}
          aria-disabled={!interactive}
          aria-describedby={hintId}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={abortDrag}
          onLostPointerCapture={abortDrag}
          onKeyDown={onKeyDown}
          className={`absolute left-0 top-0 grid h-14 w-14 place-items-center rounded-full bg-destructive-foreground text-destructive shadow-md outline-none ring-offset-2 focus-visible:ring-2 focus-visible:ring-ring ${
            dragging
              ? "transition-none"
              : "transition-transform duration-200 ease-out motion-reduce:transition-none"
          }`}
          style={{
            transform: `translateX(${progress * travel}px)`,
            cursor: interactive ? (dragging ? "grabbing" : "grab") : "not-allowed",
            opacity: disabled ? 0.6 : 1,
          }}
        >
          {busy ? (
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
          ) : (
            <ChevronsRight className="h-5 w-5" aria-hidden />
          )}
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {armed
            ? "Release to confirm"
            : `${Math.round(SLIDE_CONFIRM_THRESHOLD * 100)}% to confirm`}
        </span>
        <button
          type="button"
          onClick={fallback}
          disabled={!interactive}
          className="text-[11px] font-semibold text-destructive underline underline-offset-2 disabled:opacity-50"
        >
          {fallbackLabel}
        </button>
      </div>
      <p id={hintId} className="sr-only">
        {`${label}. Drag the handle to the right past ${Math.round(
          SLIDE_CONFIRM_THRESHOLD * 100,
        )} percent, or press Enter to confirm. Arrow keys adjust the slider. The “${fallbackLabel}” button does the same thing without a drag.`}
      </p>
    </div>
  );
}
