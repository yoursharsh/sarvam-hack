import { Component, type MutableRefObject, type ReactNode, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";

export type OrbVisualStage = "idle" | "listening" | "processing" | "saved";

interface VoiceOrb3DProps {
  stage: OrbVisualStage;
  audioLevelRef: MutableRefObject<number>;
  reducedMotion: boolean;
}

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAudio;
  uniform float uSwirl;
  uniform float uPulse;

  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vDisplace;

  // Compact 3D simplex noise (Ashima)
  vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod(i, 289.0);
    vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 1.0 / 7.0;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  void main() {
    // Organic breathing + swirling vortex + live audio ripple
    float angle = uSwirl * uTime * 1.4 + position.y * (1.2 + uSwirl * 1.6);
    mat2 rot = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
    vec3 p = position;
    p.xz = mix(p.xz, rot * p.xz, uSwirl * 0.45);

    float n1 = snoise(p * 1.55 + vec3(0.0, uTime * 0.42, uTime * 0.28));
    float n2 = snoise(p * 3.1 - vec3(uTime * 0.65, 0.0, uTime * 0.5));

    float breathe = sin(uTime * 1.35) * 0.025;
    float amp = 0.048 + uAudio * 0.24 + uSwirl * 0.095 + uPulse * 0.09;
    float disp = (n1 * 0.72 + n2 * 0.28) * amp + breathe;

    vec3 newPosition = position + normal * disp;
    vDisplace = disp;
    vNormal = normalize(normalMatrix * normal);

    vec4 mvPos = modelViewMatrix * vec4(newPosition, 1.0);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uCoreColor;
  uniform vec3 uRimColor;
  uniform vec3 uAccentColor;
  uniform float uAudio;
  uniform float uPulse;
  uniform float uTime;

  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vDisplace;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPos);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.35);

    // Dual luxury specular studio lights
    vec3 L1 = normalize(vec3(-0.6, 0.8, 0.9));
    vec3 L2 = normalize(vec3(0.75, -0.5, 0.55));
    float spec1 = pow(max(dot(reflect(-L1, N), V), 0.0), 36.0);
    float spec2 = pow(max(dot(reflect(-L2, N), V), 0.0), 18.0);

    float crest = smoothstep(-0.08, 0.16, vDisplace);
    vec3 base = mix(uCoreColor, uAccentColor, crest * (0.35 + uAudio * 0.48));
    vec3 rim = uRimColor * fresnel * (1.05 + uAudio * 0.65 + uPulse * 0.9);
    vec3 spec = vec3(1.0) * (spec1 * 0.48) + uRimColor * (spec2 * 0.24);

    vec3 color = base + rim + spec;
    // Crisp emerald confirmation flash
    color = mix(color, vec3(0.32, 0.97, 0.76), uPulse * 0.45 * (0.5 + fresnel));

    gl_FragColor = vec4(color, 1.0);
  }
`;

const PALETTES = {
  idle: {
    core: new THREE.Color("#0b1016"),
    accent: new THREE.Color("#143330"),
    rim: new THREE.Color("#1ddba8"),
  },
  listening: {
    core: new THREE.Color("#07221d"),
    accent: new THREE.Color("#00a87e"),
    rim: new THREE.Color("#4effcf"),
  },
  processing: {
    core: new THREE.Color("#101433"),
    accent: new THREE.Color("#494fdf"),
    rim: new THREE.Color("#8b92ff"),
  },
  saved: {
    core: new THREE.Color("#082b22"),
    accent: new THREE.Color("#00c896"),
    rim: new THREE.Color("#6effd8"),
  },
};

function LiquidOrbMesh({
  stage,
  audioLevelRef,
}: {
  stage: OrbVisualStage;
  audioLevelRef: MutableRefObject<number>;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const pulseRef = useRef(0);
  const prevStageRef = useRef<OrbVisualStage>(stage);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAudio: { value: 0 },
      uSwirl: { value: 0 },
      uPulse: { value: 0 },
      uCoreColor: { value: PALETTES.idle.core.clone() },
      uAccentColor: { value: PALETTES.idle.accent.clone() },
      uRimColor: { value: PALETTES.idle.rim.clone() },
    }),
    []
  );

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const speed =
      stage === "processing" ? 1.85 : stage === "listening" ? 1.35 : 0.75;
    uniforms.uTime.value += dt * speed;

    // Trigger crisp emerald pulse upon entering saved state
    if (stage === "saved" && prevStageRef.current !== "saved") {
      pulseRef.current = 1.0;
    }
    prevStageRef.current = stage;
    pulseRef.current = Math.max(0, pulseRef.current - dt * 1.45);
    uniforms.uPulse.value = pulseRef.current;

    const targetAudio = stage === "listening" ? audioLevelRef.current : 0;
    const targetSwirl = stage === "processing" ? 1.0 : 0.0;
    const smoothFast = 1 - Math.exp(-12 * dt);
    const smoothColor = 1 - Math.exp(-5.5 * dt);

    uniforms.uAudio.value += (targetAudio - uniforms.uAudio.value) * smoothFast;
    uniforms.uSwirl.value += (targetSwirl - uniforms.uSwirl.value) * smoothColor;

    const pal = PALETTES[stage];
    uniforms.uCoreColor.value.lerp(pal.core, smoothColor);
    uniforms.uAccentColor.value.lerp(pal.accent, smoothColor);
    uniforms.uRimColor.value.lerp(pal.rim, smoothColor);

    if (meshRef.current) {
      meshRef.current.rotation.y += dt * (stage === "processing" ? 1.15 : 0.24);
      meshRef.current.rotation.x = Math.sin(uniforms.uTime.value * 0.4) * 0.14;
      const targetScale = 1 + uniforms.uAudio.value * 0.11 + pulseRef.current * 0.08;
      meshRef.current.scale.setScalar(targetScale);
    }
  });

  return (
    <mesh ref={meshRef}>
      <icosahedronGeometry args={[1.22, 36]} />
      <shaderMaterial
        vertexShader={VERTEX_SHADER}
        fragmentShader={FRAGMENT_SHADER}
        uniforms={uniforms}
      />
    </mesh>
  );
}

class WebGLErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function StaticCssOrb({ stage }: { stage: OrbVisualStage }) {
  const bg =
    stage === "listening"
      ? "radial-gradient(circle at 30% 24%, #3ef7c8 0%, #008c68 52%, #06261f 100%)"
      : stage === "processing"
      ? "radial-gradient(circle at 30% 24%, #8288ff 0%, #3d43c6 55%, #12153a 100%)"
      : stage === "saved"
      ? "radial-gradient(circle at 30% 24%, #6effd8 0%, #00a87e 52%, #072b22 100%)"
      : "radial-gradient(circle at 30% 22%, #242b35 0%, #10141a 58%, #07090c 100%)";

  return (
    <div
      aria-hidden="true"
      className="h-44 w-44 rounded-full border border-white/18 shadow-[0_24px_56px_rgba(0,0,0,0.85),inset_0_1.5px_1px_rgba(255,255,255,0.28)] transition-colors duration-300"
      style={{ background: bg }}
    />
  );
}

export function VoiceOrb3D({ stage, audioLevelRef, reducedMotion }: VoiceOrb3DProps) {
  if (reducedMotion) {
    return <StaticCssOrb stage={stage} />;
  }

  return (
    <WebGLErrorBoundary fallback={<StaticCssOrb stage={stage} />}>
      <div className="pointer-events-none h-56 w-56 sm:h-60 sm:w-60" aria-hidden="true">
        <Canvas
          dpr={[1, 1.75]}
          camera={{ position: [0, 0, 3.45], fov: 42 }}
          gl={{
            antialias: true,
            alpha: true,
            powerPreference: "high-performance",
          }}
        >
          <LiquidOrbMesh stage={stage} audioLevelRef={audioLevelRef} />
        </Canvas>
      </div>
    </WebGLErrorBoundary>
  );
}
