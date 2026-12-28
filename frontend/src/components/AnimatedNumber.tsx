import { useEffect, useRef, useState } from "react";
import { useMotionValue, useReducedMotion, useSpring } from "framer-motion";
import { formatINR } from "../lib/languages";

interface AnimatedINRProps {
  value: number;
  className?: string;
}

/**
 * Critically damped spring rupee counter (Apple bounce: 0, duration: 0.42s).
 * Always renders with strict tabular numerals so digit transitions never shift surrounding layout.
 */
export function AnimatedINR({ value, className = "" }: AnimatedINRProps) {
  const prefersReduced = useReducedMotion();
  const motionVal = useMotionValue(value);
  const springVal = useSpring(motionVal, {
    stiffness: 240,
    damping: 30,
    mass: 0.9,
  });
  const [display, setDisplay] = useState(value);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current || prefersReduced) {
      firstRender.current = false;
      motionVal.jump(value);
      setDisplay(value);
      return;
    }
    motionVal.set(value);
  }, [value, motionVal, prefersReduced]);

  useEffect(() => {
    const unsubscribe = springVal.on("change", (latest) => {
      // Snap cleanly when within 0.5 rupees of target
      if (Math.abs(latest - value) < 0.5) {
        setDisplay(value);
      } else {
        setDisplay(Math.round(latest));
      }
    });
    return unsubscribe;
  }, [springVal, value]);

  const settledText = formatINR(value);
  return (
    <span className={`tabular-nums-strict ${className}`}>
      <span aria-hidden="true">{formatINR(display)}</span>
      <span className="sr-only">{settledText}</span>
    </span>
  );
}
