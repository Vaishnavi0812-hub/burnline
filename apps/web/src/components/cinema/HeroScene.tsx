import { useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, ChromaticAberration, EffectComposer, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { Beam, COLORS, PITS, RiftGround, toWorld, useTex } from "./rift3d";

export interface HeroGame {
  game: number;
  /** ten icon URLs: blue picks then red picks */
  icons: (string | null)[];
}

const TILE = 0.46;
const GAP = 0.07;
const ROW = TILE + 0.16;
/** seconds into the scene at which game g's row has dealt in, and when it ignites */
const dealAt = (g: number) => 0.9 + g * 0.55;
const burnAt = (g: number, total: number) => dealAt(total) + 0.6 + g * 0.45;

function Tile({ url, game, total, col, reduced }: { url: string | null; game: number; total: number; col: number; reduced: boolean }) {
  const tex = useTex(url);
  const ref = useRef<THREE.Group>(null);
  const face = useRef<THREE.MeshBasicMaterial>(null);
  const edge = useRef<THREE.MeshBasicMaterial>(null);
  const isLive = game === total - 1;
  const x = (col - 4.5) * (TILE + GAP) + (col >= 5 ? 0.22 : -0.22);
  const seed = useMemo(() => Math.random() * 10, []);
  useFrame(({ clock }) => {
    const t = reduced ? 99 : clock.elapsedTime;
    const g = ref.current;
    if (!g || !face.current || !edge.current) return;
    // deal: flip in from edge-on
    const d = THREE.MathUtils.clamp((t - dealAt(game) - col * 0.04) / 0.5, 0, 1);
    const e = 1 - Math.pow(1 - d, 3);
    g.rotation.y = (1 - e) * Math.PI * 0.5;
    g.scale.setScalar(0.001 + e);
    // burn: earlier games darken, sink a little and glow at the edge
    const b = isLive ? 0 : THREE.MathUtils.clamp((t - burnAt(game, total) - col * 0.03) / 0.9, 0, 1);
    const shade = 1 - b * 0.72;
    face.current.color.setRGB(shade, shade * (1 - b * 0.1), shade * (1 - b * 0.05));
    edge.current.color.copy(isLive ? COLORS.lime : COLORS.burn).multiplyScalar(isLive ? 1.4 : 0.4 + b * 1.6 + Math.sin(t * 3 + seed) * 0.15 * b);
    g.position.y = Math.sin(t * 0.8 + seed) * 0.02 - b * 0.04;
  });
  return (
    <group ref={ref} position={[x, 0, 0]}>
      <mesh position={[0, 0, -0.004]}>
        <planeGeometry args={[TILE + 0.04, TILE + 0.04]} />
        <meshBasicMaterial ref={edge} toneMapped={false} />
      </mesh>
      <mesh>
        <planeGeometry args={[TILE, TILE]} />
        <meshBasicMaterial key={tex ? "t" : "n"} ref={face} map={tex ?? undefined} color={tex ? "#fff" : "#222"} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** Embers rising off the burned rows. */
function Embers({ count = 420, width, height, reduced }: { count?: number; width: number; height: number; reduced: boolean }) {
  const ref = useRef<THREE.Points>(null);
  const { pos, speed } = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const speed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * width;
      pos[i * 3 + 1] = Math.random() * height - height * 0.6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 1.2;
      speed[i] = 0.15 + Math.random() * 0.45;
    }
    return { pos, speed };
  }, [count, width, height]);
  useFrame(({ clock }, dt) => {
    if (reduced || !ref.current) return;
    const a = ref.current.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      let y = a.getY(i) + speed[i]! * dt;
      if (y > height * 0.7) y = -height * 0.6;
      a.setY(i, y);
      a.setX(i, a.getX(i) + Math.sin(clock.elapsedTime * 0.7 + i) * dt * 0.05);
    }
    a.needsUpdate = true;
  });
  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[pos, 3]} />
      </bufferGeometry>
      <pointsMaterial color={COLORS.burn} size={0.035} sizeAttenuation transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </points>
  );
}

function PitBeacon({ at, color }: { at: [number, number]; color: THREE.Color }) {
  const [x, z] = toWorld(at[0], at[1]);
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ring.current) return;
    const k = (clock.elapsedTime * 0.5) % 1;
    ring.current.scale.setScalar(0.4 + k * 1.6);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k);
  });
  return (
    <group position={[x, 0, z]}>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.3, 0.34, 64]} />
        <meshBasicMaterial color={color} transparent toneMapped={false} />
      </mesh>
      <Beam color={color} height={2.6} radius={0.1} opacity={0.3} />
    </group>
  );
}

/** Fly-in, then a slow drift that follows the pointer a little. */
function Rig({ reduced }: { reduced: boolean }) {
  const { camera, pointer } = useThree();
  const look = useMemo(() => new THREE.Vector3(1.9, 0.9, -0.4), []);
  useFrame(({ clock }) => {
    const t = reduced ? 10 : clock.elapsedTime;
    const intro = 1 - Math.pow(1 - Math.min(t / 3.2, 1), 3);
    const drift = reduced ? 0 : Math.sin(t * 0.12) * 0.6;
    const target = new THREE.Vector3(1.4 + drift + pointer.x * 0.5, 3.6 + pointer.y * 0.3, 9.8);
    const start = new THREE.Vector3(0.5, 11, 14);
    camera.position.lerpVectors(start, target, intro);
    camera.lookAt(look);
  });
  return null;
}

export default function HeroScene({ version, games, reduced }: { version: string; games: HeroGame[]; reduced: boolean }) {
  const total = games.length;
  const width = 10 * (TILE + GAP) + 0.44;
  return (
    <Canvas dpr={[1, 1.75]} camera={{ fov: 34, position: [0.5, 11, 14], near: 0.1, far: 80 }} gl={{ antialias: true, powerPreference: "high-performance" }}>
      <color attach="background" args={["#07080a"]} />
      <fog attach="fog" args={["#07080a", 8, 22]} />
      <ambientLight intensity={0.5} />
      <directionalLight position={[3, 8, 5]} intensity={1.1} color="#fff2e0" />
      <group position={[1.2, 0, -1.6]} rotation-y={-0.32}>
        <RiftGround version={version} dim={0.42} />
        <PitBeacon at={PITS.dragon} color={COLORS.burn} />
        <PitBeacon at={PITS.baron} color={COLORS.lime} />
      </group>
      {/* the burn ledger: five games of a real Fearless series, game one furthest back */}
      <group position={[2.35, 0.55, 0.6]} rotation={[-0.06, -0.3, 0]} scale={0.72}>
        {games.map((g, gi) => (
          <group key={g.game} position={[0, (total - 1 - gi) * ROW, -(total - 1 - gi) * 0.42]}>
            {g.icons.map((u, c) => (
              <Tile key={c} url={u} game={gi} total={total} col={c} reduced={reduced} />
            ))}
          </group>
        ))}
        <group position={[0, 1.2, -1]}>
          <Embers width={width} height={3.2} reduced={reduced} />
        </group>
      </group>
      <Rig reduced={reduced} />
      <EffectComposer multisampling={0}>
        <Bloom intensity={1.1} luminanceThreshold={0.5} luminanceSmoothing={0.25} mipmapBlur />
        <ChromaticAberration offset={new THREE.Vector2(0.0006, 0.0004)} radialModulation={false} modulationOffset={0} />
        <Vignette offset={0.2} darkness={0.8} />
      </EffectComposer>
    </Canvas>
  );
}
