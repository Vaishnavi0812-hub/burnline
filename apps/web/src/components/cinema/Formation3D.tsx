import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { COMMIT_RADIUS } from "@burnline/engine";
import { Beam, COLORS, RiftGround, toWorld, unitsToWorld, WORLD } from "./rift3d";

export interface Formation3DProps {
  version: string;
  pit: [number, number];
  /** Density grid in minimap space, row-major, cells x cells. */
  grid: number[];
  cells: number;
  max: number;
  color: string;
  onHover?: (count: number | null) => void;
}

/** Positions as terrain: each grid cell becomes a column whose height is its share of the busiest cell. */
function Columns({ grid, cells, max, color, onHover }: Omit<Formation3DProps, "version" | "pit">) {
  const ref = useRef<THREE.InstancedMesh>(null);
  // cells under 6% of the busiest one are noise at this zoom; the 2D view still shows every position
  const cellsWithData = useMemo(() => grid.map((c, i) => ({ c, i })).filter((d) => d.c > 0 && d.c / max >= 0.06), [grid, max]);
  const grow = useRef(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const size = WORLD / cells;
  const top = new THREE.Color(color);
  const base = new THREE.Color("#16171b");

  useEffect(() => {
    grow.current = 0;
  }, [grid]);

  useFrame((_, dt) => {
    const m = ref.current;
    if (!m || grow.current >= 1) return;
    grow.current = Math.min(1, grow.current + dt * 0.9);
    const e = 1 - Math.pow(1 - grow.current, 4);
    const o = new THREE.Object3D();
    const col = new THREE.Color();
    cellsWithData.forEach(({ c, i }, k) => {
      const share = c / max;
      const h = Math.max(0.015, Math.pow(share, 0.85) * 1.5 * e);
      const cx = (i % cells) * size - WORLD / 2 + size / 2;
      const cz = Math.floor(i / cells) * size - WORLD / 2 + size / 2;
      o.position.set(cx, h / 2, cz);
      o.scale.set(size * 0.86, h, size * 0.86);
      o.updateMatrix();
      m.setMatrixAt(k, o.matrix);
      col.copy(base).lerp(top, 0.15 + Math.sqrt(share) * 0.85).multiplyScalar(0.55 + share * 1.8);
      m.setColorAt(k, col);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh
      key={cellsWithData.length}
      ref={ref}
      args={[undefined, undefined, cellsWithData.length]}
      onPointerMove={(e) => {
        e.stopPropagation();
        const id = e.instanceId ?? null;
        if (id !== hovered) {
          setHovered(id);
          onHover?.(id === null ? null : cellsWithData[id]?.c ?? null);
        }
      }}
      onPointerOut={() => {
        setHovered(null);
        onHover?.(null);
      }}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial roughness={0.35} metalness={0.2} toneMapped={false} />
    </instancedMesh>
  );
}

export default function Formation3D(p: Formation3DProps) {
  const [px, pz] = toWorld(p.pit[0], p.pit[1]);
  return (
    <Canvas dpr={[1, 1.75]} camera={{ fov: 36, position: [px + 4.2, 7.4, pz + 6.6], near: 0.1, far: 80 }} gl={{ antialias: true }}>
      <color attach="background" args={["#060607"]} />
      <fog attach="fog" args={["#060607", 10, 24]} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[5, 9, 4]} intensity={1.2} color="#fff6e8" />
      <RiftGround version={p.version} dim={0.34} />
      <group position={[px, 0, pz]}>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, 0]}>
          <ringGeometry args={[unitsToWorld(COMMIT_RADIUS) - 0.02, unitsToWorld(COMMIT_RADIUS), 96]} />
          <meshBasicMaterial color={COLORS.lime} transparent opacity={0.8} toneMapped={false} />
        </mesh>
        <Beam color={COLORS.bone} height={2.2} radius={0.06} opacity={0.2} />
      </group>
      <Columns grid={p.grid} cells={p.cells} max={p.max} color={p.color} onHover={p.onHover} />
      <OrbitControls makeDefault target={[px, 0, pz]} enableDamping dampingFactor={0.08} minDistance={1.8} maxDistance={13} maxPolarAngle={Math.PI * 0.45} autoRotate autoRotateSpeed={0.25} />
      <EffectComposer multisampling={0}>
        <Bloom intensity={0.6} luminanceThreshold={0.6} mipmapBlur />
        <Vignette offset={0.25} darkness={0.7} />
      </EffectComposer>
    </Canvas>
  );
}
