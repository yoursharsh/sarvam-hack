import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import type { ResolvedTheme } from "../lib/theme";

interface SpotlightCardProps {
  id?: string;
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  as?: "div" | "section";
  ariaLabel?: string;
  theme?: ResolvedTheme;
  tiltMax?: number;
  spotlightTone?: "sage" | "ochre" | "terracotta" | "neutral";
  radiusClass?: string;
  enableTilt?: boolean;
  showBorderSheen?: boolean;
  style?: React.CSSProperties;
}

const TILT_SPRING = { stiffness: 260, damping: 28, mass: 0.65 };
const SPOT_SPRING = { stiffness: 320, damping: 32, mass: 0.45 };

function getSpotlightColors(
  tone: SpotlightCardProps["spotlightTone"],
  theme: ResolvedTheme
) {
  if (theme === "dark") {
    switch (tone) {
      case "ochre":
        return {
          surface: "rgba(229, 169, 60, 0.10)",
          border: "rgba(229, 169, 60, 0.45)",
        };
      case "terracotta":
        return {
          surface: "rgba(224, 109, 83, 0.10)",
          border: "rgba(224, 109, 83, 0.42)",
        };
      case "neutral":
        return {
          surface: "rgba(242, 237, 230, 0.065)",
          border: "rgba(242, 237, 230, 0.28)",
        };
      case "sage":
      default:
        return {
          surface: "rgba(82, 183, 136, 0.095)",
          border: "rgba(82, 183, 136, 0.42)",
        };
    }
  }

  // Warm Alabaster (Light Mode) — refined mineral satin specular sheen
  switch (tone) {
    case "ochre":
      return {
        surface: "rgba(184, 134, 11, 0.075)",
        border: "rgba(184, 134, 11, 0.36)",
      };
    case "terracotta":
      return {
        surface: "rgba(200, 90, 50, 0.07)",
        border: "rgba(200, 90, 50, 0.34)",
      };
    case "neutral":
      return {
        surface: "rgba(26, 24, 22, 0.04)",
        border: "rgba(26, 24, 22, 0.22)",
      };
    case "sage":
    default:
      return {
        surface: "rgba(31, 94, 75, 0.068)",
        border: "rgba(31, 94, 75, 0.32)",
      };
  }
}

export function SpotlightCard({
  id,
  children,
  className = "",
  innerClassName = "",
  as = "div",
  ariaLabel,
  theme = "dark",
  tiltMax = 2.4,
  spotlightTone = "sage",
  radiusClass = "rounded-[22px]",
  enableTilt = true,
  showBorderSheen = true,
  style,
}: SpotlightCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const prefersReduced = Boolean(useReducedMotion());
  const [finePointer, setFinePointer] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => setFinePointer(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const canInteract3D = finePointer && !prefersReduced;

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const rawSpotX = useMotionValue(0);
  const rawSpotY = useMotionValue(0);
  const rawSpotOpacity = useMotionValue(0);

  const rotateX = useSpring(rawRotateX, TILT_SPRING);
  const rotateY = useSpring(rawRotateY, TILT_SPRING);
  const spotX = useSpring(rawSpotX, SPOT_SPRING);
  const spotY = useSpring(rawSpotY, SPOT_SPRING);
  const spotOpacity = useSpring(rawSpotOpacity, { stiffness: 260, damping: 30 });

  const colors = getSpotlightColors(spotlightTone, theme);

  const surfaceSpotlight = useMotionTemplate`radial-gradient(360px circle at ${spotX}px ${spotY}px, ${colors.surface}, transparent 72%)`;
  const borderSpotlight = useMotionTemplate`radial-gradient(260px circle at ${spotX}px ${spotY}px, ${colors.border}, transparent 68%)`;

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!canInteract3D || e.pointerType !== "mouse") return;
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    rawSpotX.set(x);
    rawSpotY.set(y);
    rawSpotOpacity.set(1);

    if (enableTilt) {
      const px = Math.max(-1, Math.min(1, (x / Math.max(1, rect.width) - 0.5) * 2));
      const py = Math.max(-1, Math.min(1, (y / Math.max(1, rect.height) - 0.5) * 2));
      // Subtle physical tilt capped cleanly within ±tiltMax (default ±2.4deg)
      rawRotateX.set(-py * tiltMax);
      rawRotateY.set(px * tiltMax);
    }
  }

  function handlePointerLeave() {
    rawRotateX.set(0);
    rawRotateY.set(0);
    rawSpotOpacity.set(0);
  }

  const MotionTag = as === "section" ? motion.section : motion.div;

  return (
    <div
      id={id}
      className={`spotlight-perspective ${className}`}
      style={{ perspective: canInteract3D && enableTilt ? 1000 : undefined }}
    >
      <MotionTag
        ref={cardRef}
        aria-label={ariaLabel}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={{
          ...style,
          rotateX: canInteract3D && enableTilt ? rotateX : 0,
          rotateY: canInteract3D && enableTilt ? rotateY : 0,
          transformStyle: canInteract3D && enableTilt ? "preserve-3d" : undefined,
        }}
        className={`relative h-full w-full ${radiusClass} ${innerClassName}`}
      >
        {/* Cursor-tracking 1px specular border highlight */}
        {canInteract3D && showBorderSheen && (
          <motion.div
            aria-hidden="true"
            style={{
              background: borderSpotlight,
              opacity: spotOpacity,
              padding: "1px",
              WebkitMask:
                "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
              WebkitMaskComposite: "xor",
              maskComposite: "exclude",
            }}
            className={`pointer-events-none absolute -inset-[1px] z-20 ${radiusClass}`}
          />
        )}

        {/* Cursor-tracking radial surface specular sheen */}
        {canInteract3D && (
          <motion.div
            aria-hidden="true"
            style={{
              background: surfaceSpotlight,
              opacity: spotOpacity,
            }}
            className={`pointer-events-none absolute inset-0 z-10 overflow-hidden ${radiusClass}`}
          />
        )}

        {children}
      </MotionTag>
    </div>
  );
}
