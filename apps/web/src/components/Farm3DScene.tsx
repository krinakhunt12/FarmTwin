import { useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

export interface ScenePlot {
  id: string;
  name: string;
  cropName: string;
  growthPercent: number;
  soilMoisture: number;
  color: string;
  gridX?: number;
  gridY?: number;
  gridW?: number;
  gridH?: number;
  irrigating?: boolean;
}

export const DEMO_PLOTS: ScenePlot[] = [
  { id: '1', name: 'Groundnut', cropName: 'Groundnut', growthPercent: 62, soilMoisture: 56, color: '#738A52', gridX: 0, gridY: 0, gridW: 3, gridH: 2, irrigating: true },
  { id: '2', name: 'Cotton', cropName: 'Cotton', growthPercent: 48, soilMoisture: 45, color: '#9BAF80', gridX: 3, gridY: 0, gridW: 3, gridH: 2 },
  { id: '3', name: 'Cumin', cropName: 'Cumin', growthPercent: 74, soilMoisture: 34, color: '#A78A4F', gridX: 0, gridY: 2, gridW: 3, gridH: 2 },
  { id: '4', name: 'Wheat', cropName: 'Wheat', growthPercent: 81, soilMoisture: 61, color: '#C9A227', gridX: 3, gridY: 2, gridW: 3, gridH: 2, irrigating: true },
];

const WIDTH = 9;
const DEPTH = 6.6;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function webglAvailable() {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl'));
  } catch {
    return false;
  }
}

/** Plants grow with crop progress and sway with wind. */
function Crops({ w, d, color, growth, still }: { w: number; d: number; color: string; growth: number; still: boolean }) {
  const group = useRef<THREE.Group>(null);
  const height = 0.08 + (growth / 100) * 0.65;
  const spots = useMemo(() => {
    const out: Array<[number, number]> = [];
    for (let x = -w / 2 + 0.3; x <= w / 2 - 0.25; x += 0.45) {
      for (let z = -d / 2 + 0.3; z <= d / 2 - 0.25; z += 0.45) out.push([x, z]);
    }
    return out;
  }, [w, d]);
  useFrame(({ clock }) => {
    if (still || !group.current) return;
    group.current.children.forEach((plant, i) => {
      plant.rotation.z = Math.sin(clock.elapsedTime * 1.6 + i * 0.35) * 0.07;
    });
  });
  return (
    <group ref={group}>
      {spots.map(([x, z], i) => (
        <group key={i} position={[x, 0.16, z]}>
          <mesh position={[0, height / 2, 0]}>
            <coneGeometry args={[0.13, height, 6]} />
            <meshStandardMaterial color={color} roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Droplets falling over a region: used for both rain and sprinkling. */
function Drops({ count, w, d, top, speed, still }: { count: number; w: number; d: number; top: number; speed: number; still: boolean }) {
  const ref = useRef<THREE.Points>(null);
  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr.set([(Math.random() - 0.5) * w, Math.random() * top, (Math.random() - 0.5) * d], i * 3);
    }
    return arr;
  }, [count, w, d, top]);
  useFrame((_, delta) => {
    if (still || !ref.current) return;
    const attr = ref.current.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      const y = attr.getY(i) - delta * speed;
      attr.setY(i, y < 0.1 ? top : y);
    }
    attr.needsUpdate = true;
  });
  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial color="#4C9ED9" size={0.07} />
    </points>
  );
}

function SensorBeacon({ position, alert, still }: { position: [number, number, number]; alert: boolean; still: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!still) ref.current?.scale.setScalar(1 + Math.sin(clock.elapsedTime * (alert ? 7 : 3)) * 0.2);
  });
  return (
    <group position={position}>
      <mesh position={[0, 0.45, 0]}>
        <cylinderGeometry args={[0.035, 0.05, 0.9, 8]} />
        <meshStandardMaterial color="#183D2B" />
      </mesh>
      <mesh ref={ref} position={[0, 0.98, 0]}>
        <sphereGeometry args={[0.11, 16, 16]} />
        <meshStandardMaterial color={alert ? '#E6A23C' : '#C7F36B'} emissive={alert ? '#E6A23C' : '#C7F36B'} emissiveIntensity={0.7} />
      </mesh>
    </group>
  );
}

/** Sky colour and sun position follow the simulated hour. */
function Sky({ hour, raining }: { hour: number; raining: boolean }) {
  const daylight = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
  const sky = new THREE.Color('#0C1710').lerp(new THREE.Color(raining ? '#B9C4C0' : '#E9EFE2'), Math.min(1, daylight * 1.6));
  const angle = ((hour - 6) / 12) * Math.PI;
  return (
    <>
      <color attach="background" args={[sky.r, sky.g, sky.b]} />
      <ambientLight intensity={0.3 + daylight * 0.55} />
      <directionalLight position={[Math.cos(angle) * 10, 3 + daylight * 9, 5]} intensity={0.25 + daylight * (raining ? 0.5 : 1.1)} color={daylight < 0.35 ? '#FFC58A' : '#FFFFFF'} />
    </>
  );
}

export function Farm3DScene({
  plots = DEMO_PLOTS,
  height = 380,
  gridCols = 6,
  gridRows = 4,
  hour = 11,
  raining = false,
  lowPerf = false,
  selectedId,
  onSelect,
}: {
  plots?: ScenePlot[];
  height?: number;
  gridCols?: number;
  gridRows?: number;
  hour?: number;
  raining?: boolean;
  lowPerf?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
}) {
  const [supported] = useState(webglAvailable);
  const still = reducedMotion();
  const list = plots.length ? plots : DEMO_PLOTS;

  if (lowPerf || !supported) {
    return (
      <div style={{ minHeight: height }} className="w-full rounded-md border border-line dark:border-darkline bg-[#E9EFE2] dark:bg-[#102018] p-4 grid grid-cols-2 gap-3">
        {list.slice(0, 8).map((p) => (
          <button key={p.id} type="button" onClick={() => onSelect?.(p.id)} style={{ borderColor: p.color }} className="rounded-md border-4 bg-surface dark:bg-darksurface p-3 text-left">
            <div className="font-semibold text-sm truncate">{p.name}</div>
            <div className="font-mono-num text-xs text-muted">Moisture {p.soilMoisture}% · Growth {p.growthPercent.toFixed(0)}%</div>
          </button>
        ))}
      </div>
    );
  }

  const cw = WIDTH / gridCols;
  const cd = DEPTH / gridRows;

  return (
    <div style={{ height }} className="w-full rounded-md overflow-hidden border border-line dark:border-darkline">
      <Canvas dpr={[1, 1.5]} camera={{ position: [6.6, 6, 7.4], fov: 38 }}>
        <Sky hour={hour} raining={raining} />
        <RoundedBox args={[WIDTH + 0.6, 0.45, DEPTH + 0.6]} radius={0.08} position={[0, -0.24, 0]}>
          <meshStandardMaterial color="#183D2B" roughness={0.9} />
        </RoundedBox>
        <mesh position={[-WIDTH / 2 + 0.1, 0.5, -DEPTH / 2 + 0.1]}>
          <cylinderGeometry args={[0.35, 0.35, 0.95, 20]} />
          <meshStandardMaterial color="#4C9ED9" roughness={0.35} />
        </mesh>
        {list.map((p) => {
          const w = (p.gridW ?? 1) * cw - 0.15;
          const d = (p.gridH ?? 1) * cd - 0.15;
          const x = -WIDTH / 2 + (p.gridX ?? 0) * cw + w / 2 + 0.07;
          const z = -DEPTH / 2 + (p.gridY ?? 0) * cd + d / 2 + 0.07;
          const dry = p.soilMoisture < 40;
          return (
            <group key={p.id} position={[x, 0, z]} onClick={(e) => { e.stopPropagation(); onSelect?.(p.id); }}>
              <mesh position={[0, 0.08, 0]}>
                <boxGeometry args={[w, 0.16, d]} />
                {/* Darker soil means wetter soil. */}
                <meshStandardMaterial color={dry ? '#A08660' : p.soilMoisture > 65 ? '#453A2D' : '#5F5040'} emissive={selectedId === p.id ? '#5E7A2A' : '#000000'} roughness={0.95} />
              </mesh>
              <Crops w={w} d={d} color={p.color} growth={p.growthPercent} still={still} />
              {p.irrigating && <Drops count={60} w={w} d={d} top={1.1} speed={1.4} still={still} />}
              <SensorBeacon position={[w / 2 - 0.2, 0.1, -d / 2 + 0.2]} alert={dry} still={still} />
            </group>
          );
        })}
        {raining && <Drops count={500} w={WIDTH + 1} d={DEPTH + 1} top={4} speed={5} still={still} />}
        <OrbitControls minDistance={5} maxDistance={17} maxPolarAngle={Math.PI / 2.2} autoRotate={!still && !onSelect} autoRotateSpeed={0.4} />
      </Canvas>
    </div>
  );
}
