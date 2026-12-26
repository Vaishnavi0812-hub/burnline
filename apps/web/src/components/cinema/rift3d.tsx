import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { MAP_PX, toSvg, unitsToPx } from "../RiftMap";

/** The Rift is a WORLD x WORLD plane centred on the origin, with the minimap's top edge at -z. */
export const WORLD = 10;
export const toWorld = (x: number, y: number): [number, number] => {
  const [px, py] = toSvg(x, y);
  return [(px / MAP_PX) * WORLD - WORLD / 2, (py / MAP_PX) * WORLD - WORLD / 2];
};
export const unitsToWorld = (u: number) => (unitsToPx(u) / MAP_PX) * WORLD;

export const COLORS = {
  lime: new THREE.Color("#c6f432"),
  burn: new THREE.Color("#ff3d8b"),
  bone: new THREE.Color("#eee8dc"),
  blue: new THREE.Color("#4f8dff"),
  red: new THREE.Color("#f2475c"),
  bg: new THREE.Color("#07080a"),
};

/** Approximate pit centres in game units (Summoner's Rift). */
export const PITS = {
  dragon: [9866, 4414] as [number, number],
  baron: [5007, 10471] as [number, number],
};

export const mapUrl = (version: string) => `https://ddragon.leagueoflegends.com/cdn/${version}/img/map/map11.png`;

const loader = new THREE.TextureLoader();
loader.setCrossOrigin("anonymous");
const cache = new Map<string, THREE.Texture>();

/** Loads a texture once per URL; returns null until it arrives (or if it fails), so scenes render immediately. */
export function useTex(url: string | null | undefined): THREE.Texture | null {
  const [tex, setTex] = useState<THREE.Texture | null>(() => (url ? cache.get(url) ?? null : null));
  useEffect(() => {
    if (!url) return setTex(null);
    const hit = cache.get(url);
    if (hit) return setTex(hit);
    let live = true;
    loader.load(
      url,
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        cache.set(url, t);
        if (live) setTex(t);
      },
      undefined,
      () => live && setTex(null),
    );
    return () => {
      live = false;
    };
  }, [url]);
  return tex;
}

/** The minimap laid flat, darkened and tinted so data on top of it carries the colour. */
export function RiftGround({ version, dim = 0.4 }: { version: string; dim?: number }) {
  const tex = useTex(version ? mapUrl(version) : null);
  const grid = useMemo(() => {
    const g = new THREE.GridHelper(WORLD, 24, "#c6f432", "#c6f432");
    const m = g.material as THREE.LineBasicMaterial;
    m.transparent = true;
    m.opacity = 0.06;
    m.depthWrite = false;
    return g;
  }, []);
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[WORLD, WORLD]} />
        <meshStandardMaterial key={tex ? "t" : "n"} map={tex ?? undefined} color={tex ? new THREE.Color(dim, dim, dim * 1.02) : "#101114"} roughness={0.95} metalness={0.05} />
      </mesh>
      <primitive object={grid} position={[0, 0.004, 0]} />
      {/* bevelled slab edge so the map reads as an object in space */}
      <mesh position={[0, -0.09, 0]}>
        <boxGeometry args={[WORLD + 0.08, 0.16, WORLD + 0.08]} />
        <meshStandardMaterial color="#0d0e11" roughness={0.6} metalness={0.4} />
      </mesh>
    </group>
  );
}

/** A soft vertical light column, additive, for objective pits. */
export function Beam({ color, height = 2.4, radius = 0.16, opacity = 0.35 }: { color: THREE.Color; height?: number; radius?: number; opacity?: number }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { uColor: { value: color }, uOpacity: { value: opacity } },
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader:
          "uniform vec3 uColor; uniform float uOpacity; varying vec2 vUv; void main(){ float a = pow(1.0 - vUv.y, 1.6) * uOpacity; gl_FragColor = vec4(uColor * 1.6, a); }",
      }),
    [color, opacity],
  );
  return (
    <mesh position={[0, height / 2, 0]} material={mat}>
      <cylinderGeometry args={[radius * 0.6, radius, height, 32, 1, true]} />
    </mesh>
  );
}
