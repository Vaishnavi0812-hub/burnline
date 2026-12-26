import { useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Billboard, Html, Line, OrbitControls } from "@react-three/drei";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { COMMIT_RADIUS, REGION_RADIUS, type Frame } from "@burnline/engine";
import { interpolate } from "../RiftMap";
import { Beam, COLORS, RiftGround, toWorld, unitsToWorld, useTex } from "./rift3d";

export interface Replay3DProps {
  version: string;
  frames: Frame[];
  t: number;
  spawnAt: number;
  pit: [number, number];
  kills: { t: number; x: number; y: number; victim: number }[];
  icons: (string | null)[];
  names: string[];
  focus: "blue" | "red";
  playing: boolean;
}

const TRAIL_SECONDS = 8;
const TRAIL_STEPS = 16;

function Token({ x, z, alive, side, icon, focus, name }: { x: number; z: number; alive: boolean; side: "blue" | "red"; icon: string | null; focus: boolean; name: string }) {
  const tex = useTex(icon);
  // positions are already interpolated per animation frame by the replay clock
  const color = side === "blue" ? COLORS.blue : COLORS.red;
  const h = alive ? (focus ? 0.62 : 0.5) : 0.08;
  return (
    <group position={[x, 0, z]}>
      {/* ground ring */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.012, 0]}>
        <ringGeometry args={[0.1, 0.135, 40]} />
        <meshBasicMaterial color={color} transparent opacity={alive ? 0.9 : 0.25} toneMapped={false} />
      </mesh>
      {alive && <Beam color={color} height={h} radius={0.05} opacity={focus ? 0.55 : 0.35} />}
      <Billboard position={[0, h + 0.15, 0]}>
        <mesh>
          <circleGeometry args={[0.15, 40]} />
          <meshBasicMaterial key={tex ? "t" : "n"} map={tex ?? undefined} color={alive ? "#ffffff" : "#444"} transparent opacity={alive ? 1 : 0.35} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0, -0.001]}>
          <circleGeometry args={[0.172, 40]} />
          <meshBasicMaterial color={alive ? color : "#333"} toneMapped={false} />
        </mesh>
      </Billboard>
      {focus && alive && (
        <Html position={[0, h + 0.42, 0]} center distanceFactor={7} style={{ pointerEvents: "none" }}>
          <div className="tok-label">{name}</div>
        </Html>
      )}
    </group>
  );
}

function PitRings({ pit, t, spawnAt }: { pit: [number, number]; t: number; spawnAt: number }) {
  const [px, pz] = toWorld(pit[0], pit[1]);
  const pulse = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!pulse.current) return;
    const s = 1 + ((clock.elapsedTime * 0.6) % 1) * 0.9;
    pulse.current.scale.setScalar(s);
    (pulse.current.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - ((clock.elapsedTime * 0.6) % 1));
  });
  const spawned = t >= spawnAt;
  const commit = unitsToWorld(COMMIT_RADIUS);
  const region = unitsToWorld(REGION_RADIUS);
  return (
    <group position={[px, 0, pz]}>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.008, 0]}>
        <ringGeometry args={[region - 0.012, region, 96]} />
        <meshBasicMaterial color={COLORS.bone} transparent opacity={0.22} toneMapped={false} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.009, 0]}>
        <ringGeometry args={[commit - 0.02, commit, 96]} />
        <meshBasicMaterial color={COLORS.lime} transparent opacity={0.75} toneMapped={false} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.006, 0]}>
        <circleGeometry args={[commit, 96]} />
        <meshBasicMaterial color={COLORS.lime} transparent opacity={0.05} toneMapped={false} />
      </mesh>
      <mesh ref={pulse} rotation-x={-Math.PI / 2} position={[0, 0.01, 0]}>
        <ringGeometry args={[commit * 0.6, commit * 0.63, 96]} />
        <meshBasicMaterial color={spawned ? COLORS.burn : COLORS.lime} transparent opacity={0.4} toneMapped={false} />
      </mesh>
      <Beam color={spawned ? COLORS.burn : COLORS.bone} height={spawned ? 2.4 : 1.2} radius={0.07} opacity={spawned ? 0.45 : 0.16} />
    </group>
  );
}

function KillBurst({ x, z, age, blueVictim }: { x: number; z: number; age: number; blueVictim: boolean }) {
  const k = Math.min(age / 2.5, 1);
  return (
    <group position={[x, 0.02, z]}>
      <mesh rotation-x={-Math.PI / 2} scale={0.2 + k * 0.9}>
        <ringGeometry args={[0.18, 0.24, 40]} />
        <meshBasicMaterial color={blueVictim ? COLORS.blue : COLORS.red} transparent opacity={(1 - k) * 0.9} toneMapped={false} />
      </mesh>
      <Beam color={COLORS.burn} height={1.4 * (1 - k)} radius={0.07} opacity={(1 - k) * 0.7} />
    </group>
  );
}

/** Slow cinematic drift around the pit while playing; the user can grab the camera at any time. */
function CameraRig({ target, playing }: { target: [number, number]; playing: boolean }) {
  const { camera } = useThree();
  const intro = useRef(0);
  useFrame((_, dt) => {
    if (intro.current < 1) {
      intro.current = Math.min(1, intro.current + dt * 0.45);
      const e = 1 - Math.pow(1 - intro.current, 3);
      const from = new THREE.Vector3(target[0] * 0.2, 9, target[1] * 0.2 + 6);
      const to = new THREE.Vector3(target[0] + 2.2, 5.6, target[1] + 5.2);
      camera.position.lerpVectors(from, to, e);
      camera.lookAt(target[0], 0, target[1]);
    }
  });
  return <OrbitControls makeDefault target={[target[0], 0, target[1]]} enablePan enableDamping dampingFactor={0.08} minDistance={2.2} maxDistance={14} maxPolarAngle={Math.PI * 0.44} autoRotate={playing} autoRotateSpeed={0.35} />;
}

export default function Replay3D(p: Replay3DProps) {
  const f = interpolate(p.frames, p.t);
  const [px, pz] = toWorld(p.pit[0], p.pit[1]);
  const trails = useMemo(() => {
    const out: [number, number, number][][] = Array.from({ length: 10 }, () => []);
    for (let s = TRAIL_STEPS; s >= 0; s--) {
      const fr = interpolate(p.frames, p.t - (s / TRAIL_STEPS) * TRAIL_SECONDS);
      if (!fr) continue;
      fr.pos.forEach((q, i) => {
        if (!fr.alive[i]) return;
        const [x, z] = toWorld(q[0]!, q[1]!);
        const prev = out[i]!.at(-1);
        if (prev && Math.hypot(prev[0] - x, prev[2] - z) > 1.6) out[i] = []; // recall / teleport: break the trail
        out[i]!.push([x, 0.03, z]);
      });
    }
    return out;
  }, [p.frames, p.t]);
  const kills = p.kills.filter((k) => k.t <= p.t && k.t > p.t - 2.5);

  return (
    <Canvas shadows={false} dpr={[1, 1.75]} camera={{ fov: 38, position: [px, 9, pz + 6], near: 0.1, far: 80 }} gl={{ antialias: true, powerPreference: "high-performance" }}>
      <color attach="background" args={["#060607"]} />
      <fog attach="fog" args={["#060607", 9, 22]} />
      <ambientLight intensity={0.55} />
      <directionalLight position={[4, 8, 3]} intensity={1.1} color="#fff6e8" />
      <pointLight position={[px, 1.2, pz]} intensity={t3(p.t >= p.spawnAt)} distance={4} color={p.t >= p.spawnAt ? "#ff3d8b" : "#c6f432"} />
      <RiftGround version={p.version} />
      <PitRings pit={p.pit} t={p.t} spawnAt={p.spawnAt} />
      {trails.map((pts, i) =>
        pts.length > 1 ? (
          <Line key={i} points={pts} color={i < 5 ? "#4f8dff" : "#f2475c"} lineWidth={(i < 5) === (p.focus === "blue") ? 2.2 : 1.4} transparent opacity={0.55} />
        ) : null,
      )}
      {f &&
        f.pos.map((q, i) => {
          const [x, z] = toWorld(q[0]!, q[1]!);
          const side = i < 5 ? "blue" : "red";
          return <Token key={i} x={x} z={z} alive={!!f.alive[i]} side={side} icon={p.icons[i] ?? null} focus={side === p.focus} name={p.names[i] ?? ""} />;
        })}
      {kills.map((k, i) => {
        const [x, z] = toWorld(k.x, k.y);
        return <KillBurst key={`${k.t}-${i}`} x={x} z={z} age={p.t - k.t} blueVictim={k.victim < 5} />;
      })}
      <CameraRig target={[px, pz]} playing={p.playing} />
      <EffectComposer multisampling={0}>
        <Bloom intensity={0.9} luminanceThreshold={0.55} luminanceSmoothing={0.2} mipmapBlur />
        <Vignette eskil={false} offset={0.25} darkness={0.75} />
      </EffectComposer>
    </Canvas>
  );
}

const t3 = (spawned: boolean) => (spawned ? 6 : 2.5);
