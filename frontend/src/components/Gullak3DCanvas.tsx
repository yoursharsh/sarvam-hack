import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { GullakFinish } from "../lib/preferences";
import type { ResolvedTheme } from "../lib/theme";
import type { BudgetStatus } from "../lib/types";

export type GullakReactionKind = "none" | "expense" | "restore" | "budget_up";

export interface Gullak3DCanvasProps {
  finish: GullakFinish;
  theme: ResolvedTheme;
  fillRatio: number; // 0..1 remaining monthly budget fraction
  budgetStatus: BudgetStatus;
  reducedMotion: boolean;
  reactionKey: number;
  reactionKind: GullakReactionKind;
  isVisible: boolean;
  dragTargetRef: React.MutableRefObject<{ yaw: number; pitch: number; dragging: boolean }>;
  wakeCanvasRef: React.MutableRefObject<(() => void) | null>;
  onContextLost?: () => void;
}

interface FinishPbrSpec {
  baseHex: string;
  fleckA: string;
  fleckB: string;
  roughnessMin: number;
  roughnessMax: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  bumpScale: number;
  brushed?: boolean;
  glazed?: boolean;
  emblemBg: string;
  emblemRim: string;
  emblemInk: string;
  emblemSeat: string;
  emblemMetalness: number;
  emblemRoughness: number;
  rimLightColor: string;
  rimLightIntensity: number;
  envIntensityDark: number;
  envIntensityLight: number;
}

const FINISH_PBR: Record<GullakFinish, FinishPbrSpec> = {
  terracotta: {
    baseHex: "#BC5734",
    fleckA: "#963E20",
    fleckB: "#DB815C",
    roughnessMin: 0.72,
    roughnessMax: 0.94,
    metalness: 0.02,
    clearcoat: 0.03,
    clearcoatRoughness: 0.84,
    bumpScale: 0.021,
    emblemBg: "#C99A44",
    emblemRim: "#EBD085",
    emblemInk: "#361B04",
    emblemSeat: "#6F2B14",
    emblemMetalness: 0.84,
    emblemRoughness: 0.27,
    rimLightColor: "#FFD9B2",
    rimLightIntensity: 1.25,
    envIntensityDark: 0.88,
    envIntensityLight: 0.72,
  },
  midnight: {
    baseHex: "#232125",
    fleckA: "#121014",
    fleckB: "#3B3740",
    roughnessMin: 0.24,
    roughnessMax: 0.44,
    metalness: 0.09,
    clearcoat: 0.48,
    clearcoatRoughness: 0.20,
    bumpScale: 0.009,
    glazed: true,
    emblemBg: "#D2935E",
    emblemRim: "#F0BE93",
    emblemInk: "#1E0E06",
    emblemSeat: "#100E12",
    emblemMetalness: 0.88,
    emblemRoughness: 0.22,
    rimLightColor: "#EAC6A8",
    rimLightIntensity: 1.65,
    envIntensityDark: 1.18,
    envIntensityLight: 0.95,
  },
  ivory: {
    baseHex: "#E6DDC8",
    fleckA: "#C5B79C",
    fleckB: "#F7F3E8",
    roughnessMin: 0.46,
    roughnessMax: 0.70,
    metalness: 0.02,
    clearcoat: 0.14,
    clearcoatRoughness: 0.46,
    bumpScale: 0.014,
    emblemBg: "#AD7B43",
    emblemRim: "#D6A96E",
    emblemInk: "#241205",
    emblemSeat: "#988B76",
    emblemMetalness: 0.80,
    emblemRoughness: 0.29,
    rimLightColor: "#FFF3DC",
    rimLightIntensity: 1.05,
    envIntensityDark: 0.94,
    envIntensityLight: 0.78,
  },
  forest: {
    baseHex: "#1F5342",
    fleckA: "#13352A",
    fleckB: "#3D826A",
    roughnessMin: 0.16,
    roughnessMax: 0.34,
    metalness: 0.05,
    clearcoat: 0.74,
    clearcoatRoughness: 0.13,
    bumpScale: 0.008,
    glazed: true,
    emblemBg: "#DFBE74",
    emblemRim: "#F6E2A8",
    emblemInk: "#142920",
    emblemSeat: "#0F2B22",
    emblemMetalness: 0.86,
    emblemRoughness: 0.24,
    rimLightColor: "#C2EFE0",
    rimLightIntensity: 1.4,
    envIntensityDark: 1.24,
    envIntensityLight: 1.02,
  },
  brass: {
    baseHex: "#C69745",
    fleckA: "#9B6E24",
    fleckB: "#EBC97E",
    roughnessMin: 0.20,
    roughnessMax: 0.40,
    metalness: 0.90,
    clearcoat: 0.12,
    clearcoatRoughness: 0.26,
    bumpScale: 0.011,
    brushed: true,
    emblemBg: "#563810",
    emblemRim: "#F5DC98",
    emblemInk: "#F8E5AC",
    emblemSeat: "#3B2609",
    emblemMetalness: 0.88,
    emblemRoughness: 0.25,
    rimLightColor: "#FFF2C8",
    rimLightIntensity: 1.6,
    envIntensityDark: 1.32,
    envIntensityLight: 1.12,
  },
};

function seededNoise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Hand-thrown Indian terracotta Gullak geometry using LatheGeometry with
 * ultra-subtle organic potter's-wheel micro-imperfections so the silhouette feels
 * crafted by hand rather than extruded by CAD.
 */
function buildGullakBodyGeometry(): THREE.LatheGeometry {
  const controlPts: Array<[number, number]> = [
    [0.0, -0.96],
    [0.44, -0.96],
    [0.51, -0.93],
    [0.495, -0.86],
    [0.59, -0.76],
    [0.80, -0.58],
    [0.98, -0.32],
    [1.06, -0.02],
    [1.045, 0.24],
    [0.945, 0.46],
    [0.83, 0.59],
    // Subtle double hand-thrown potter's wheel shoulder rings
    [0.782, 0.635],
    [0.794, 0.672],
    [0.722, 0.72],
    [0.635, 0.78],
    [0.495, 0.84],
    [0.478, 0.89],
    // Sculpted crown rim
    [0.555, 0.945],
    [0.538, 0.992],
    [0.428, 1.022],
    [0.235, 1.038],
    [0.0, 1.042],
  ];

  const curve = new THREE.SplineCurve(
    controlPts.map(([r, y]) => new THREE.Vector2(r, y))
  );
  const sampled = curve.getPoints(76);
  sampled[0].x = 0;
  sampled[sampled.length - 1].x = 0;

  const geom = new THREE.LatheGeometry(sampled, 96);

  // Subtle organic hand-thrown variation (zero faceting, zero symmetry break at medallion seat)
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 0.08 || y < -0.90 || y > 0.96) continue;
    const angle = Math.atan2(z, x);
    // Keep front medallion zone calm so the bezel sits perfectly flush
    const frontAtten = 1 - 0.75 * Math.exp(-Math.pow(angle - Math.PI / 2, 2) * 5 - Math.pow(y - 0.06, 2) * 8);
    const organic =
      (Math.sin(angle * 3 + y * 5.2) * 0.0028 +
        Math.cos(angle * 5 - y * 9.5) * 0.0016 +
        Math.sin(y * 28.0) * 0.0014) *
      frontAtten;
    const scale = (r + organic) / r;
    pos.setX(i, x * scale);
    pos.setZ(i, z * scale);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generates non-repeating procedural PBR maps (albedo + bump + roughness) locally
 * via HTML Canvas with zero external assets (offline & strict CSP compliant).
 */
function createMaterialTextures(spec: FinishPbrSpec): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const albedoCanvas = document.createElement("canvas");
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d")!;

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext("2d")!;

  const midRough = Math.round(((spec.roughnessMin + spec.roughnessMax) * 0.5) * 255);
  ctx.fillStyle = spec.baseHex;
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = "#808080";
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = `rgb(${midRough},${midRough},${midRough})`;
  rCtx.fillRect(0, 0, size, size);

  const rand = seededNoise(spec.baseHex.charCodeAt(1) * 997 + spec.baseHex.charCodeAt(3) * 31 + 17);

  // Kiln firing & glaze pooling tonal variation (subtle vertical + radial mottling)
  const kilnGrad = ctx.createLinearGradient(0, 0, 0, size);
  kilnGrad.addColorStop(0, "rgba(255, 248, 236, 0.08)");
  kilnGrad.addColorStop(0.45, "rgba(255, 255, 255, 0.0)");
  kilnGrad.addColorStop(0.84, "rgba(18, 10, 6, 0.14)");
  kilnGrad.addColorStop(1, "rgba(10, 6, 4, 0.28)");
  ctx.fillStyle = kilnGrad;
  ctx.fillRect(0, 0, size, size);

  // Soft low-frequency glaze / kiln clouds so surface never looks uniformly flat
  const cloudCount = spec.brushed ? 18 : 42;
  for (let i = 0; i < cloudCount; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rad = 28 + rand() * 78;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    const warm = rand() > 0.5;
    g.addColorStop(0, warm ? "rgba(255, 244, 228, 0.045)" : "rgba(16, 10, 6, 0.055)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

    // Matching subtle roughness mottle
    const rg = rCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    const rv = Math.round(
      (warm ? spec.roughnessMin : spec.roughnessMax) * 255
    );
    rg.addColorStop(0, `rgba(${rv},${rv},${rv},0.28)`);
    rg.addColorStop(1, `rgba(${rv},${rv},${rv},0)`);
    rCtx.fillStyle = rg;
    rCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // Horizontal wheel-thrown clay striations OR directional brushed brass micro-lines
  const lineCount = spec.brushed ? 440 : 175;
  for (let i = 0; i < lineCount; i++) {
    const y = rand() * size;
    const alpha = spec.brushed
      ? 0.045 + rand() * 0.095
      : spec.glazed
      ? 0.012 + rand() * 0.024
      : 0.02 + rand() * 0.042;
    const isLight = rand() > 0.5;
    ctx.fillStyle = isLight
      ? `rgba(255, 250, 240, ${alpha.toFixed(3)})`
      : `rgba(18, 12, 8, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, y, size, spec.brushed ? 0.9 : 1.7);

    const bVal = isLight ? 142 : 112;
    bCtx.fillStyle = `rgba(${bVal}, ${bVal}, ${bVal}, ${(alpha * 2.0).toFixed(3)})`;
    bCtx.fillRect(0, y, size, spec.brushed ? 0.9 : 1.9);

    const rBand = Math.round(
      (isLight ? spec.roughnessMin : spec.roughnessMax) * 255
    );
    rCtx.fillStyle = `rgba(${rBand},${rBand},${rBand},${(alpha * 2.2).toFixed(3)})`;
    rCtx.fillRect(0, y, size, spec.brushed ? 1.0 : 1.8);
  }

  // Fine mineral / grog clay grain speckling
  const speckCount = spec.brushed ? 700 : spec.glazed ? 2200 : 5400;
  for (let i = 0; i < speckCount; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.45 + rand() * (spec.brushed ? 0.7 : 1.35);
    ctx.fillStyle = rand() > 0.46 ? spec.fleckA : spec.fleckB;
    ctx.globalAlpha = spec.brushed ? 0.07 : spec.glazed ? 0.09 + rand() * 0.09 : 0.13 + rand() * 0.15;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    const bv = Math.round(102 + rand() * 52);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.globalAlpha = spec.glazed ? 0.22 : 0.38;
    bCtx.fillRect(x, y, r * 1.2, r * 1.2);
  }
  ctx.globalAlpha = 1;
  bCtx.globalAlpha = 1;

  // Hand-burnished twin artisan collar band on the upper shoulder
  const collarY = size * 0.21;
  ctx.strokeStyle = spec.emblemRim;
  ctx.globalAlpha = spec.brushed ? 0.25 : 0.34;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(0, collarY);
  ctx.lineTo(size, collarY);
  ctx.stroke();

  ctx.globalAlpha = spec.brushed ? 0.16 : 0.22;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(0, collarY + 5);
  ctx.lineTo(size, collarY + 5);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.anisotropy = 4;

  return { map, bumpMap, roughnessMap };
}

/**
 * Embossed metallic ₹ medallion face texture + crisp relief bump & brushed roughness maps.
 */
function createRupeeMedallionTextures(spec: FinishPbrSpec): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;

  const b = document.createElement("canvas");
  b.width = size;
  b.height = size;
  const bCtx = b.getContext("2d")!;

  // Brushed metallic radial sheen
  const grad = ctx.createRadialGradient(
    size * 0.34,
    size * 0.28,
    14,
    size * 0.5,
    size * 0.5,
    size * 0.52
  );
  grad.addColorStop(0, spec.emblemRim);
  grad.addColorStop(0.55, spec.emblemBg);
  grad.addColorStop(0.9, spec.emblemBg);
  grad.addColorStop(1, spec.emblemSeat);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = "#707070";
  bCtx.fillRect(0, 0, size, size);

  // Subtle concentric spun-metal brushing
  ctx.strokeStyle = "rgba(255,250,235,0.08)";
  ctx.lineWidth = 1.5;
  for (let r = 24; r < size * 0.45; r += 8) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Twin recessed coin bezel rings
  ctx.strokeStyle = spec.emblemInk;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.425, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = spec.emblemRim;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.395, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  bCtx.strokeStyle = "#e0e0e0";
  bCtx.lineWidth = 10;
  bCtx.beginPath();
  bCtx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
  bCtx.stroke();

  // Crisp embossed ₹ mark with warm upper-left rim catchlight + dark relief shadow
  const rupeeFont = "700 258px 'Plus Jakarta Sans', 'Segoe UI', 'Noto Sans', Georgia, serif";
  ctx.font = rupeeFont;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // Soft top-left catchlight edge
  ctx.fillStyle = "rgba(255, 250, 236, 0.38)";
  ctx.fillText("₹", size / 2 - 3, size / 2 + 12);
  // Subtle lower-right recessed cast shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.30)";
  ctx.fillText("₹", size / 2 + 4, size / 2 + 20);
  // Deep metallic-ink embossed glyph
  ctx.fillStyle = spec.emblemInk;
  ctx.fillText("₹", size / 2, size / 2 + 15);

  bCtx.fillStyle = "#ffffff";
  bCtx.font = rupeeFont;
  bCtx.textAlign = "center";
  bCtx.textBaseline = "middle";
  bCtx.fillText("₹", size / 2, size / 2 + 15);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

function createContactShadowTexture(theme: ResolvedTheme, tightness = 1): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const maxAlpha = (theme === "dark" ? 0.72 : 0.34) * tightness;
  const midAlpha = (theme === "dark" ? 0.30 : 0.14) * tightness;

  const g = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.05,
    size / 2,
    size / 2,
    size * 0.49
  );
  g.addColorStop(0, `rgba(10, 7, 4, ${Math.min(0.85, maxAlpha).toFixed(3)})`);
  g.addColorStop(0.46, `rgba(10, 7, 4, ${Math.min(0.5, midAlpha).toFixed(3)})`);
  g.addColorStop(1, "rgba(10, 7, 4, 0)");

  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  return new THREE.CanvasTexture(c);
}

function StudioEnvironment({ theme }: { theme: ResolvedTheme }) {
  const { gl, scene, invalidate } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(theme === "dark" ? "#15120F" : "#EFE9DD");

    const panelGeom = new THREE.PlaneGeometry(10, 10);
    const keyMat = new THREE.MeshBasicMaterial({
      color: theme === "dark" ? "#FFF1DC" : "#FFFDF8",
      side: THREE.DoubleSide,
    });
    const keyPanel = new THREE.Mesh(panelGeom, keyMat);
    keyPanel.position.set(6, 7.5, 5.5);
    keyPanel.lookAt(0, 0, 0);
    envScene.add(keyPanel);

    const fillMat = new THREE.MeshBasicMaterial({
      color: theme === "dark" ? "#66615A" : "#E4DDD0",
      side: THREE.DoubleSide,
    });
    const fillPanel = new THREE.Mesh(panelGeom, fillMat);
    fillPanel.position.set(-7, 2.2, 4.2);
    fillPanel.lookAt(0, 0, 0);
    envScene.add(fillPanel);

    const rimMat = new THREE.MeshBasicMaterial({
      color: theme === "dark" ? "#E8B27A" : "#F3DEC0",
      side: THREE.DoubleSide,
    });
    const rimPanel = new THREE.Mesh(panelGeom, rimMat);
    rimPanel.position.set(-2.5, 4.2, -7.8);
    rimPanel.lookAt(0, 0, 0);
    envScene.add(rimPanel);

    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    invalidate();

    return () => {
      scene.environment = null;
      envRT.dispose();
      pmrem.dispose();
      panelGeom.dispose();
      keyMat.dispose();
      fillMat.dispose();
      rimMat.dispose();
    };
  }, [gl, scene, theme, invalidate]);

  return null;
}

function getRingColor(status: BudgetStatus, theme: ResolvedTheme): string {
  if (status === "over_budget" || status === "exhausted") {
    return theme === "dark" ? "#D26950" : "#B64D2A";
  }
  if (status === "watch_pace" || status === "low_headroom") {
    return theme === "dark" ? "#D69E39" : "#9E700A";
  }
  return theme === "dark" ? "#4EA67C" : "#1F5E4B";
}

function GullakScene({
  finish,
  theme,
  fillRatio,
  budgetStatus,
  reducedMotion,
  reactionKey,
  reactionKind,
  isVisible,
  dragTargetRef,
  wakeCanvasRef,
}: Omit<Gullak3DCanvasProps, "onContextLost">) {
  const { camera, invalidate } = useThree();
  const potGroupRef = useRef<THREE.Group | null>(null);
  const coinRef = useRef<THREE.Group | null>(null);
  const activeRingMeshRef = useRef<THREE.Mesh | null>(null);

  useEffect(() => {
    camera.lookAt(0, -0.02, 0);
    invalidate();
  }, [camera, invalidate]);

  useEffect(() => {
    wakeCanvasRef.current = invalidate;
    return () => {
      if (wakeCanvasRef.current === invalidate) {
        wakeCanvasRef.current = null;
      }
    };
  }, [invalidate, wakeCanvasRef]);

  const curYawRef = useRef(-0.2);
  const curPitchRef = useRef(0.04);
  const displayedFillRef = useRef(Math.max(0, Math.min(1, fillRatio)));
  const reactionStartRef = useRef<number>(-1);
  const reactionModeRef = useRef<GullakReactionKind>("none");

  const spec = FINISH_PBR[finish] ?? FINISH_PBR.terracotta;
  const ringColor = getRingColor(budgetStatus, theme);

  const geometries = useMemo(() => {
    const body = buildGullakBodyGeometry();
    const slotRecess = new THREE.BoxGeometry(0.42, 0.06, 0.08);
    const slotLip = new THREE.TorusGeometry(0.24, 0.023, 16, 40);

    // Sculpted stepped inset medallion: dark clay seat -> solid metallic plug -> beveled collar -> crisp ₹ face
    const medallionSeat = new THREE.TorusGeometry(0.275, 0.024, 16, 48);
    const medallionBack = new THREE.CylinderGeometry(0.252, 0.276, 0.11, 48);
    const medallionCollar = new THREE.TorusGeometry(0.256, 0.02, 18, 56);
    const medallionFace = new THREE.CircleGeometry(0.244, 48);

    // Reactive 3D metallic coin
    const coinRim = new THREE.CylinderGeometry(0.195, 0.195, 0.032, 36);
    const coinFace = new THREE.CircleGeometry(0.19, 36);

    // Integrated ceramic/stone display plinth with recessed channel for budget gauge
    const plinthBase = new THREE.CylinderGeometry(0.95, 1.0, 0.088, 72);
    const plinthTopCap = new THREE.CylinderGeometry(0.92, 0.945, 0.022, 72);
    const plinthChannelTrack = new THREE.RingGeometry(0.79, 0.865, 72);
    const plinthOuterLip = new THREE.TorusGeometry(0.915, 0.014, 14, 72);

    const potContactShadow = new THREE.PlaneGeometry(1.55, 1.55);
    const plinthShadow = new THREE.PlaneGeometry(2.75, 2.75);

    return {
      body,
      slotRecess,
      slotLip,
      medallionSeat,
      medallionBack,
      medallionCollar,
      medallionFace,
      coinRim,
      coinFace,
      plinthBase,
      plinthTopCap,
      plinthChannelTrack,
      plinthOuterLip,
      potContactShadow,
      plinthShadow,
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(geometries).forEach((g) => g.dispose());
    };
  }, [geometries]);

  const clampedFill = Math.max(0.001, Math.min(1, fillRatio));
  const activeArcGeometry = useMemo(() => {
    const thetaLen = Math.max(0.04, clampedFill * Math.PI * 2);
    return new THREE.RingGeometry(0.796, 0.858, 72, 1, Math.PI * 0.5, thetaLen);
  }, [clampedFill]);

  useEffect(() => {
    return () => {
      activeArcGeometry.dispose();
    };
  }, [activeArcGeometry]);

  const finishTextures = useMemo(() => {
    const bodyTex = createMaterialTextures(spec);
    const medallionTex = createRupeeMedallionTextures(spec);
    return { bodyTex, medallionTex };
  }, [spec]);

  useEffect(() => {
    invalidate();
    return () => {
      finishTextures.bodyTex.map.dispose();
      finishTextures.bodyTex.bumpMap.dispose();
      finishTextures.bodyTex.roughnessMap.dispose();
      finishTextures.medallionTex.map.dispose();
      finishTextures.medallionTex.bumpMap.dispose();
    };
  }, [finishTextures, invalidate]);

  const shadowTextures = useMemo(
    () => ({
      plinth: createContactShadowTexture(theme, 1.0),
      potFoot: createContactShadowTexture(theme, 1.15),
    }),
    [theme]
  );

  useEffect(() => {
    invalidate();
    return () => {
      shadowTextures.plinth.dispose();
      shadowTextures.potFoot.dispose();
    };
  }, [shadowTextures, invalidate]);

  useEffect(() => {
    if (reactionKey === 0 || reactionKind === "none") return;
    if (reducedMotion) {
      invalidate();
      return;
    }
    reactionModeRef.current = reactionKind;
    reactionStartRef.current = performance.now();
    invalidate();
  }, [reactionKey, reactionKind, reducedMotion, invalidate]);

  useEffect(() => {
    invalidate();
  }, [fillRatio, budgetStatus, theme, isVisible, reducedMotion, invalidate]);

  useFrame((_, rawDelta) => {
    if (!isVisible) return;
    const dt = Math.min(0.05, rawDelta);
    let keepAnimating = false;

    const restYaw = -0.2;
    const restPitch = 0.04;
    const targetYaw = reducedMotion ? restYaw : restYaw + dragTargetRef.current.yaw;
    const targetPitch = reducedMotion ? restPitch : restPitch + dragTargetRef.current.pitch;

    const lerpSpeed = dragTargetRef.current.dragging ? 16 : 7.2;
    const factor = 1 - Math.exp(-lerpSpeed * dt);
    curYawRef.current += (targetYaw - curYawRef.current) * factor;
    curPitchRef.current += (targetPitch - curPitchRef.current) * factor;

    if (
      Math.abs(targetYaw - curYawRef.current) > 0.0008 ||
      Math.abs(targetPitch - curPitchRef.current) > 0.0008 ||
      dragTargetRef.current.dragging
    ) {
      keepAnimating = true;
    }

    let bobY = 0;
    let tiltZ = 0;
    let scaleY = 1;
    let coinVisible = false;
    let coinY = 1.06;
    let coinRotY = 0;

    if (!reducedMotion && reactionStartRef.current > 0) {
      const elapsed = performance.now() - reactionStartRef.current;
      const duration = 740;
      if (elapsed < duration) {
        const t = elapsed / duration;
        keepAnimating = true;
        coinVisible = true;

        if (reactionModeRef.current === "expense") {
          const arc = Math.sin(t * Math.PI);
          coinY = 1.04 + Math.pow(t, 0.72) * 0.72;
          coinRotY = t * Math.PI * 3.0;
          bobY = -0.038 * Math.sin(t * Math.PI * 2) * (1 - t);
          scaleY = 1 - 0.022 * arc * (1 - t);
          tiltZ = 0.024 * Math.sin(t * Math.PI * 2) * (1 - t);
        } else {
          const dropT = Math.min(1, t / 0.62);
          coinY = 1.78 - dropT * dropT * 0.82;
          coinRotY = dropT * Math.PI * 2.4;
          if (t > 0.52) {
            const impactT = (t - 0.52) / 0.48;
            bobY = -0.044 * Math.sin(impactT * Math.PI) * (1 - impactT);
            scaleY = 1 - 0.025 * Math.sin(impactT * Math.PI) * (1 - impactT);
          }
        }
      } else {
        reactionStartRef.current = -1;
      }
    }

    if (potGroupRef.current) {
      potGroupRef.current.rotation.y = curYawRef.current;
      potGroupRef.current.rotation.x = curPitchRef.current;
      potGroupRef.current.rotation.z = tiltZ;
      potGroupRef.current.position.y = 0.06 + bobY;
      potGroupRef.current.scale.set(
        1 + (1 - scaleY) * 0.45,
        scaleY,
        1 + (1 - scaleY) * 0.45
      );
    }

    if (coinRef.current) {
      coinRef.current.visible = coinVisible;
      coinRef.current.position.y = coinY;
      coinRef.current.rotation.y = coinRotY;
    }

    const targetFill = Math.max(0, Math.min(1, fillRatio));
    if (Math.abs(targetFill - displayedFillRef.current) > 0.002) {
      displayedFillRef.current += (targetFill - displayedFillRef.current) * Math.min(1, dt * 8);
      if (activeRingMeshRef.current) {
        activeRingMeshRef.current.rotation.z = -0.12 * (1 - displayedFillRef.current);
      }
      keepAnimating = true;
    }

    if (keepAnimating) {
      invalidate();
    }
  });

  // Harmonious matte stone plinth colors matching Warm Obsidian / Warm Alabaster
  const plinthBodyColor = theme === "dark" ? "#211E1A" : "#E4DDD0";
  const plinthTopColor = theme === "dark" ? "#292520" : "#EDE7DC";
  const plinthTrackColor = theme === "dark" ? "#161411" : "#D4CCBD";
  const plinthRimColor = theme === "dark" ? "#3A342D" : "#D2C9B8";

  return (
    <>
      <StudioEnvironment theme={theme} />

      {/* Balanced 3-Point Warm Studio Lighting (Key + Cool/Alabaster Fill + Sculpted Rim) */}
      <ambientLight intensity={theme === "dark" ? 0.34 : 0.46} color="#FFF8EE" />
      <directionalLight
        position={[3.8, 5.6, 4.6]}
        intensity={theme === "dark" ? 1.82 : 1.52}
        color="#FFF4E2"
      />
      <directionalLight
        position={[-4.4, 2.0, 3.2]}
        intensity={theme === "dark" ? 0.62 : 0.72}
        color={theme === "dark" ? "#B8C7D6" : "#F2EEE6"}
      />
      <directionalLight
        position={[-2.2, 3.9, -4.5]}
        intensity={spec.rimLightIntensity}
        color={spec.rimLightColor}
      />

      {/* Sculpted Handcrafted Gullak Resting Firmly on the Stone Plinth */}
      <group ref={potGroupRef} position={[0, 0.06, 0]} rotation={[0.04, -0.2, 0]}>
        <mesh geometry={geometries.body}>
          <meshPhysicalMaterial
            map={finishTextures.bodyTex.map}
            bumpMap={finishTextures.bodyTex.bumpMap}
            bumpScale={spec.bumpScale}
            roughnessMap={finishTextures.bodyTex.roughnessMap}
            roughness={1.0}
            metalness={spec.metalness}
            clearcoat={spec.clearcoat}
            clearcoatRoughness={spec.clearcoatRoughness}
            envMapIntensity={
              theme === "dark" ? spec.envIntensityDark : spec.envIntensityLight
            }
          />
        </mesh>

        {/* Crown Coin Slot Surround & Deep Recessed Slot */}
        <group position={[0, 1.032, 0.025]} rotation={[0.12, 0, 0]}>
          <mesh
            geometry={geometries.slotLip}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[1.14, 0.34, 0.78]}
          >
            <meshStandardMaterial
              color={spec.emblemRim}
              metalness={spec.emblemMetalness}
              roughness={spec.emblemRoughness}
            />
          </mesh>
          <mesh geometry={geometries.slotRecess} position={[0, -0.005, 0]}>
            <meshStandardMaterial color="#0A0604" roughness={0.96} metalness={0.04} />
          </mesh>
        </group>

        {/* Sculpted Stepped Inset ₹ Medallion (Belongs Physically to the Ceramic Belly) */}
        <group position={[0, 0.05, 1.04]} rotation={[-0.03, 0, 0]}>
          {/* Dark ceramic clay seat shadow framing the inlay */}
          <mesh geometry={geometries.medallionSeat} position={[0, 0, 0.012]}>
            <meshStandardMaterial
              color={spec.emblemSeat}
              roughness={0.82}
              metalness={0.08}
            />
          </mesh>

          {/* Solid tapered metallic housing bridging cleanly into belly wall (front cap ends at z=+0.039) */}
          <mesh
            geometry={geometries.medallionBack}
            rotation={[Math.PI / 2, 0, 0]}
            position={[0, 0, -0.016]}
          >
            <meshStandardMaterial
              color={spec.emblemBg}
              metalness={spec.emblemMetalness}
              roughness={spec.emblemRoughness}
            />
          </mesh>

          {/* Outer beveled metallic bezel */}
          <mesh geometry={geometries.medallionCollar} position={[0, 0, 0.04]}>
            <meshStandardMaterial
              color={spec.emblemRim}
              metalness={spec.emblemMetalness}
              roughness={spec.emblemRoughness}
            />
          </mesh>

          {/* Embossed ₹ medallion face (proud at z=+0.045, guaranteed clear of cylinder cap) */}
          <mesh geometry={geometries.medallionFace} position={[0, 0, 0.045]}>
            <meshStandardMaterial
              map={finishTextures.medallionTex.map}
              bumpMap={finishTextures.medallionTex.bumpMap}
              bumpScale={0.024}
              metalness={spec.emblemMetalness * 0.72}
              roughness={spec.emblemRoughness + 0.06}
            />
          </mesh>
        </group>

        {/* Reactive 3D Metallic ₹ Coin (Brief 740ms Financial Feedback) */}
        <group ref={coinRef} position={[0, 1.06, 0.025]} visible={false}>
          <mesh geometry={geometries.coinRim} rotation={[Math.PI / 2, 0, 0]}>
            <meshStandardMaterial color="#E7BD62" metalness={0.88} roughness={0.22} />
          </mesh>
          <mesh geometry={geometries.coinFace} position={[0, 0, 0.017]}>
            <meshStandardMaterial
              map={finishTextures.medallionTex.map}
              bumpMap={finishTextures.medallionTex.bumpMap}
              bumpScale={0.014}
              metalness={0.85}
              roughness={0.24}
            />
          </mesh>
          <mesh
            geometry={geometries.coinFace}
            position={[0, 0, -0.017]}
            rotation={[0, Math.PI, 0]}
          >
            <meshStandardMaterial
              map={finishTextures.medallionTex.map}
              bumpMap={finishTextures.medallionTex.bumpMap}
              bumpScale={0.014}
              metalness={0.85}
              roughness={0.24}
            />
          </mesh>
        </group>
      </group>

      {/* Integrated Architectural Stone/Ceramic Display Plinth + Recessed Remaining-Budget Arc */}
      <group position={[0, -0.955, 0]}>
        {/* Outer Ambient Ground Shadow beneath the plinth */}
        <mesh
          geometry={geometries.plinthShadow}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, -0.056, 0]}
        >
          <meshBasicMaterial map={shadowTextures.plinth} transparent depthWrite={false} />
        </mesh>

        {/* Sculpted Matte Stone Display Platform */}
        <mesh geometry={geometries.plinthBase} position={[0, -0.012, 0]}>
          <meshStandardMaterial
            color={plinthBodyColor}
            roughness={0.84}
            metalness={0.05}
          />
        </mesh>
        <mesh geometry={geometries.plinthTopCap} position={[0, 0.032, 0]}>
          <meshStandardMaterial
            color={plinthTopColor}
            roughness={0.76}
            metalness={0.06}
          />
        </mesh>
        <mesh
          geometry={geometries.plinthOuterLip}
          rotation={[Math.PI / 2, 0, 0]}
          position={[0, 0.042, 0]}
        >
          <meshStandardMaterial
            color={plinthRimColor}
            roughness={0.62}
            metalness={0.14}
          />
        </mesh>

        {/* Tight Contact Shadow directly under the Gullak ceramic foot on top of the plinth */}
        <mesh
          geometry={geometries.potContactShadow}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.045, 0]}
        >
          <meshBasicMaterial map={shadowTextures.potFoot} transparent depthWrite={false} />
        </mesh>

        {/* Recessed Inlaid Gauge Channel on Plinth Top */}
        <mesh
          geometry={geometries.plinthChannelTrack}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.046, 0]}
        >
          <meshStandardMaterial
            color={plinthTrackColor}
            roughness={0.88}
            metalness={0.04}
          />
        </mesh>

        {/* Flush Inlaid Remaining Monthly Budget Arc (Restrained Ceramic-Metal Tone, Zero Neon) */}
        {fillRatio > 0.005 && (
          <mesh
            ref={activeRingMeshRef}
            geometry={activeArcGeometry}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0.049, 0]}
          >
            <meshStandardMaterial
              color={ringColor}
              roughness={0.42}
              metalness={0.28}
              emissive={ringColor}
              emissiveIntensity={theme === "dark" ? 0.035 : 0.0}
            />
          </mesh>
        )}
      </group>
    </>
  );
}

export default function Gullak3DCanvas(props: Gullak3DCanvasProps) {
  const { onContextLost, ...sceneProps } = props;

  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ position: [0, 1.18, 4.35], fov: 33, near: 0.1, far: 30 }}
      gl={{
        antialias: true,
        alpha: true,
        powerPreference: "default",
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: props.theme === "dark" ? 1.03 : 0.99,
      }}
      onCreated={({ gl }) => {
        gl.setClearColor(0x000000, 0);
        const canvas = gl.domElement;
        const handleLost = (e: Event) => {
          e.preventDefault();
          onContextLost?.();
        };
        canvas.addEventListener("webglcontextlost", handleLost, false);
      }}
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        background: "transparent",
      }}
    >
      <GullakScene {...sceneProps} />
    </Canvas>
  );
}
