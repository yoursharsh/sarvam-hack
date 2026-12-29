import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import type { ResolvedTheme } from "../lib/theme";
import type { CommandStage } from "./HeroStage";

interface VoiceWaveCanvasProps {
  stage: CommandStage;
  theme: ResolvedTheme;
  audioLevelRef: React.MutableRefObject<number>;
  saveFlyTrigger: number;
  reducedMotion?: boolean;
  onStreakLand?: () => void;
}

interface WaveSpec {
  freq: number;
  speed: number;
  baseAmp: number;
  phase: number;
  yRatio: number;
  width: number;
  role: "sage" | "ochre" | "sageSoft" | "terracotta";
}

const WAVES: WaveSpec[] = [
  { freq: 0.0042, speed: 0.011, baseAmp: 10, phase: 0.0, yRatio: 0.44, width: 1.35, role: "sage" },
  { freq: 0.0058, speed: -0.009, baseAmp: 8, phase: 1.8, yRatio: 0.54, width: 1.25, role: "ochre" },
  { freq: 0.0031, speed: 0.007, baseAmp: 13, phase: 3.4, yRatio: 0.49, width: 1.1, role: "sageSoft" },
  { freq: 0.0071, speed: 0.013, baseAmp: 6, phase: 4.9, yRatio: 0.58, width: 1.0, role: "terracotta" },
];

function getPalette(theme: ResolvedTheme) {
  if (theme === "dark") {
    return {
      sage: [82, 183, 136] as const,
      ochre: [229, 169, 60] as const,
      sageSoft: [116, 211, 165] as const,
      terracotta: [224, 109, 83] as const,
      cometHead: "#F6D88C",
      cometTail: "rgba(82, 183, 136, 0.0)",
      cometMid: "rgba(82, 183, 136, 0.85)",
      cometGold: "rgba(229, 169, 60, 0.95)",
      ringColor: "rgba(82, 183, 136, ",
    };
  }
  return {
    sage: [31, 94, 75] as const,
    ochre: [184, 134, 11] as const,
    sageSoft: [54, 128, 103] as const,
    terracotta: [200, 90, 50] as const,
    cometHead: "#B8860B",
    cometTail: "rgba(31, 94, 75, 0.0)",
    cometMid: "rgba(31, 94, 75, 0.82)",
    cometGold: "rgba(184, 134, 11, 0.92)",
    ringColor: "rgba(31, 94, 75, ",
  };
}

function quadPoint(
  t: number,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number
) {
  const mt = 1 - t;
  return {
    x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
    y: mt * mt * y0 + 2 * mt * t * cy + t * t * y1,
  };
}

export function VoiceWaveCanvas({
  stage,
  theme,
  audioLevelRef,
  saveFlyTrigger,
  reducedMotion = false,
  onStreakLand,
}: VoiceWaveCanvasProps) {
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cometCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<CommandStage>(stage);
  const themeRef = useRef<ResolvedTheme>(theme);
  const gatherUntilRef = useRef<number>(0);
  const onStreakLandRef = useRef(onStreakLand);

  const prefersReduced = Boolean(useReducedMotion()) || reducedMotion;

  stageRef.current = stage;
  themeRef.current = theme;
  onStreakLandRef.current = onStreakLand;

  // Ambient Hero Acoustic Sine Waves (faint behind hero, 60fps AnalyserNode-reactive)
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId: number | null = null;
    let time = 0;
    let smoothedAudio = 0;
    let smoothedActive = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, parent.clientWidth);
      const h = Math.max(1, parent.clientHeight);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (isStatic = false) => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      if (w <= 0 || h <= 0) return;

      const curStage = stageRef.current;
      const curTheme = themeRef.current;
      const palette = getPalette(curTheme);

      const isActiveVoice = curStage === "listening" || curStage === "speaking";
      const isProcessing = curStage === "processing";
      const targetAudio = isStatic
        ? 0
        : isActiveVoice
        ? Math.max(0.14, audioLevelRef.current)
        : isProcessing
        ? 0.22
        : 0;
      const targetActive = isStatic
        ? 0
        : isActiveVoice
        ? 1
        : isProcessing
        ? 0.55
        : 0;

      // Smooth spring-like damping toward live energy
      smoothedAudio += (targetAudio - smoothedAudio) * 0.16;
      smoothedActive += (targetActive - smoothedActive) * 0.08;

      // Brief convergence gather when an expense saves
      const nowMs = performance.now();
      const gatherRemain = Math.max(0, (gatherUntilRef.current - nowMs) / 260);
      const gatherPinch = Math.sin(gatherRemain * Math.PI);

      ctx.clearRect(0, 0, w, h);

      const baseOpacityBoost = curTheme === "dark" ? 1 : 0.85;

      for (let idx = 0; idx < WAVES.length; idx++) {
        const wave = WAVES[idx];
        const rgb = palette[wave.role];

        // Emphasize amber-gold when Bulbul is speaking, sage when listening
        const roleBoost =
          curStage === "speaking" && wave.role === "ochre"
            ? 1.45
            : curStage === "listening" && wave.role === "sage"
            ? 1.38
            : 1.0;

        const alpha = Math.min(
          0.46,
          (0.14 + smoothedActive * 0.16 + smoothedAudio * 0.16 + gatherPinch * 0.16) *
            roleBoost *
            baseOpacityBoost
        );
        const lineWidth =
          wave.width + smoothedActive * 0.65 + smoothedAudio * 1.15 + gatherPinch * 0.5;

        const amp =
          (wave.baseAmp + smoothedAudio * (26 + idx * 5) + smoothedActive * 6) *
          (1 - gatherPinch * 0.52);

        const yBase =
          h * wave.yRatio + (h * 0.48 - h * wave.yRatio) * (gatherPinch * 0.65);

        ctx.beginPath();
        const step = w > 900 ? 12 : 10;
        for (let x = 0; x <= w + step; x += step) {
          // Soft envelope peaking across the center/right hero stage
          const nx = x / w;
          const envelope = Math.sin(nx * Math.PI);
          const harmonic =
            Math.sin(x * wave.freq + time * (wave.speed * 60) + wave.phase) +
            0.35 *
              Math.sin(
                x * wave.freq * 1.85 - time * (wave.speed * 42) + wave.phase * 1.3
              );
          const y = yBase + harmonic * amp * (0.35 + 0.65 * envelope);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = "round";
        ctx.stroke();
      }

      // Soft radial destination-out mask behind hero text blocks so lines never strike through numbers/headings
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";

      const eraseEllipse = (
        cx: number,
        cy: number,
        rx: number,
        ry: number,
        peakAlpha: number
      ) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / Math.max(1, rx));
        const grad = ctx.createRadialGradient(0, 0, rx * 0.25, 0, 0, rx);
        grad.addColorStop(0, `rgba(0,0,0,${peakAlpha})`);
        grad.addColorStop(0.62, `rgba(0,0,0,${(peakAlpha * 0.85).toFixed(2)})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      if (w >= 900) {
        // Desktop: protect left balance/budget text block + right subtitle/example text area
        eraseEllipse(w * 0.22, h * 0.46, w * 0.28, h * 0.56, 0.96);
        eraseEllipse(w * 0.72, h * 0.22, w * 0.32, h * 0.28, 0.86);
      } else {
        // Mobile: protect top hero balance + headings so waves whisper around the margins
        eraseEllipse(w * 0.48, h * 0.42, w * 0.56, h * 0.46, 0.94);
      }
      ctx.restore();
    };

    resize();

    if (prefersReduced) {
      drawFrame(true);
      const onResizeStatic = () => {
        resize();
        drawFrame(true);
      };
      window.addEventListener("resize", onResizeStatic);
      return () => {
        window.removeEventListener("resize", onResizeStatic);
      };
    }

    let isOnScreen = true;
    let isDocVisible = typeof document === "undefined" ? true : !document.hidden;

    const shouldAnimateNow = () => {
      if (!isOnScreen || !isDocVisible) return false;
      const cur = stageRef.current;
      return (
        cur === "listening" ||
        cur === "processing" ||
        cur === "speaking" ||
        performance.now() < gatherUntilRef.current
      );
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const loop = () => {
      if (!shouldAnimateNow()) {
        rafId = null;
        drawFrame(true);
        return;
      }
      const speedMult =
        stageRef.current === "listening" || stageRef.current === "speaking"
          ? 1.55
          : 1.35;
      time += 0.016 * speedMult;
      drawFrame(false);
      rafId = requestAnimationFrame(loop);
    };

    const syncAnimationState = () => {
      if (shouldAnimateNow()) {
        if (rafId === null) {
          rafId = requestAnimationFrame(loop);
        }
      } else {
        stopLoop();
        drawFrame(true);
      }
    };

    const onResize = () => {
      resize();
      if (rafId === null) drawFrame(true);
    };

    const onVisibilityChange = () => {
      isDocVisible = !document.hidden;
      syncAnimationState();
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined" && canvas.parentElement) {
      observer = new IntersectionObserver(
        (entries) => {
          isOnScreen = entries.some((entry) => entry.isIntersecting);
          syncAnimationState();
        },
        { threshold: 0.01 }
      );
      observer.observe(canvas.parentElement);
    }

    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibilityChange);
    syncAnimationState();

    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      observer?.disconnect();
      stopLoop();
    };
  }, [prefersReduced, theme, stage, saveFlyTrigger, audioLevelRef]);

  // Ephemeral Sage-Gold Comet Arc from Command Bar -> Recent Ledger on LOG_EXPENSE Save
  useEffect(() => {
    if (saveFlyTrigger === 0 || prefersReduced) return;

    const canvas = cometCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    gatherUntilRef.current = performance.now() + 260;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const sourceEl = document.getElementById("hero-command-bar");
    const targetEl = document.getElementById("recent-ledger-card");

    const sRect = sourceEl?.getBoundingClientRect();
    const tRect = targetEl?.getBoundingClientRect();

    const sx = sRect ? sRect.left + sRect.width * 0.56 : vw * 0.62;
    const sy = sRect ? sRect.top + sRect.height * 0.5 : 190;
    const tx = tRect ? tRect.left + Math.min(180, tRect.width * 0.35) : vw * 0.62;
    // Clamp target inside viewport bottom so the comet visibly streaks toward the ledger even on shorter screens
    const rawTy = tRect ? tRect.top + 88 : vh - 120;
    const ty = Math.min(vh - 36, Math.max(sy + 140, rawTy));

    // Graceful sweeping arc bowing gently outward
    const cx = Math.min(vw - 48, Math.max(sx, tx) + Math.min(130, vw * 0.11));
    const cy = sy + (ty - sy) * 0.42;

    const palette = getPalette(themeRef.current);
    const startTime = performance.now();
    const flightMs = 640;
    const rippleMs = 300;
    let landedFired = false;
    let rafId: number | null = null;

    const animateComet = (now: number) => {
      const elapsed = now - startTime;
      ctx.clearRect(0, 0, vw, vh);

      if (elapsed <= flightMs) {
        const rawT = Math.min(1, elapsed / flightMs);
        // Strong exponential ease-out-in feel: swift launch, decisive landing
        const t = 1 - Math.pow(1 - rawT, 2.4);
        const tailSpan = 0.28;
        const segments = 24;

        ctx.save();
        for (let i = 0; i < segments; i++) {
          const frac0 = i / segments;
          const frac1 = (i + 1) / segments;
          const t0 = Math.max(0, t - tailSpan * (1 - frac0));
          const t1 = Math.max(0, t - tailSpan * (1 - frac1));
          if (t1 <= 0) continue;

          const p0 = quadPoint(t0, sx, sy, cx, cy, tx, ty);
          const p1 = quadPoint(t1, sx, sy, cx, cy, tx, ty);

          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.lineCap = "round";
          ctx.lineWidth = 1.2 + frac1 * 4.2;
          const segAlpha = Math.pow(frac1, 1.8) * (1 - rawT * 0.15);
          ctx.strokeStyle =
            frac1 > 0.65
              ? `rgba(${palette.ochre[0]}, ${palette.ochre[1]}, ${palette.ochre[2]}, ${segAlpha.toFixed(3)})`
              : `rgba(${palette.sage[0]}, ${palette.sage[1]}, ${palette.sage[2]}, ${segAlpha.toFixed(3)})`;
          ctx.stroke();
        }

        // Luminous sage-gold comet head
        const head = quadPoint(t, sx, sy, cx, cy, tx, ty);
        ctx.shadowColor = palette.cometGold;
        ctx.shadowBlur = 18;
        ctx.fillStyle = palette.cometHead;
        ctx.beginPath();
        ctx.arc(head.x, head.y, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        rafId = requestAnimationFrame(animateComet);
        return;
      }

      if (!landedFired) {
        landedFired = true;
        onStreakLandRef.current?.();
      }

      const rippleElapsed = elapsed - flightMs;
      if (rippleElapsed <= rippleMs) {
        const rp = rippleElapsed / rippleMs;
        const easeRp = 1 - Math.pow(1 - rp, 2.5);
        const radius = 8 + easeRp * 42;
        const alpha = (1 - rp) * 0.65;

        ctx.save();
        ctx.beginPath();
        ctx.arc(tx, ty, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `${palette.ringColor}${alpha.toFixed(3)})`;
        ctx.lineWidth = 2 * (1 - rp * 0.5);
        ctx.stroke();
        ctx.restore();

        rafId = requestAnimationFrame(animateComet);
        return;
      }

      ctx.clearRect(0, 0, vw, vh);
    };

    rafId = requestAnimationFrame(animateComet);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, vw, vh);
    };
  }, [saveFlyTrigger, prefersReduced]);

  return (
    <>
      {/* Faint Ambient Hero Background Waves (strictly pointer-events-none, feathered edges) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[360px] overflow-hidden"
        style={{
          maskImage:
            "linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.85) 68%, transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.85) 68%, transparent 100%)",
        }}
      >
        <canvas ref={waveCanvasRef} aria-hidden="true" className="block h-full w-full" />
      </div>

      {/* Ephemeral Viewport Comet Canvas (only draws during the 940ms save-to-ledger arc) */}
      <canvas
        ref={cometCanvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-30 h-full w-full"
      />
    </>
  );
}
