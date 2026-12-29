import { useRef, useState } from 'react';
import { Droplets, Radio, Waypoints, Wrench, ZoomIn, ZoomOut } from 'lucide-react';
import type { FarmAssetItem, PlotOverlayMode } from '@farmtwin/shared-types';
import { cn, titleCase } from '../utils/format';

export interface BuilderPlot {
  _id: string;
  name: string;
  cropName: string;
  areaInAcres: number;
  area: number;
  areaUnit: string;
  soilType: string;
  irrigationMethod: string;
  growthPercent: number;
  growthStage: string;
  soilMoisture: number;
  healthStatus: string;
  estimatedYieldKg: number;
  lastIrrigatedAt?: string;
  gridX: number;
  gridY: number;
  gridW: number;
  gridH: number;
}

export const CROP_COLORS: Record<string, string> = {
  Wheat: '#9C7C12', Rice: '#4C8038', Cotton: '#6F876B', Groundnut: '#8A6F38', Maize: '#A8821C', Sugarcane: '#5F7340',
  Potato: '#8F6B3E', Tomato: '#B8403C', Onion: '#85506A', Bajra: '#6F7C4F', Castor: '#4C6940', Cumin: '#776A45',
  Soybean: '#527A3F', Chilli: '#9E3529',
};

function irrigationAge(plot: BuilderPlot) {
  return plot.lastIrrigatedAt ? (Date.now() - new Date(plot.lastIrrigatedAt).getTime()) / 3600000 : Infinity;
}

function overlayColor(plot: BuilderPlot, mode: PlotOverlayMode): string {
  if (mode === 'moisture') {
    return plot.soilMoisture < 32 ? '#B8403C' : plot.soilMoisture < 45 ? '#A86A10' : plot.soilMoisture < 72 ? '#2F7AB0' : '#1E5F8A';
  }
  if (mode === 'health') return plot.healthStatus === 'optimal' ? '#3F7A34' : plot.healthStatus === 'moderate' ? '#A86A10' : '#B8403C';
  if (mode === 'irrigation') return irrigationAge(plot) < 24 ? '#1E5F8A' : irrigationAge(plot) < 72 ? '#2F7AB0' : '#7A8079';
  return CROP_COLORS[plot.cropName] ?? '#5F7340';
}

const LEGENDS: Partial<Record<PlotOverlayMode, Array<[string, string]>>> = {
  moisture: [['#B8403C', 'Dry (<32%)'], ['#A86A10', '32–45%'], ['#2F7AB0', '45–72%'], ['#1E5F8A', 'Wet (>72%)']],
  health: [['#3F7A34', 'Optimal'], ['#A86A10', 'Moderate'], ['#B8403C', 'Stressed / critical']],
  irrigation: [['#1E5F8A', 'Irrigated < 24 h'], ['#2F7AB0', '< 72 h'], ['#7A8079', 'Not recently']],
};

const BASE_W = 760;
const BASE_H = 420;

export function Farm2DBuilder({
  gridCols = 6,
  gridRows = 4,
  plots,
  assets = [],
  boundary = [],
  drawing = false,
  overlay = 'crop',
  selectedPlotId,
  onSelectPlot,
  onMovePlot,
  onMoveAsset,
  onAddBoundaryPoint,
}: {
  gridCols?: number;
  gridRows?: number;
  plots: BuilderPlot[];
  assets?: FarmAssetItem[];
  boundary?: Array<{ x: number; y: number }>;
  drawing?: boolean;
  overlay: PlotOverlayMode;
  selectedPlotId?: string | null;
  onSelectPlot?: (plot: BuilderPlot) => void;
  onMovePlot?: (plot: BuilderPlot, gridX: number, gridY: number) => void;
  onMoveAsset?: (assetId: string, x: number, y: number) => void;
  onAddBoundaryPoint?: (point: { x: number; y: number }) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{ kind: 'plot' | 'asset'; id: string } | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const percentAt = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)),
    };
  };

  const drop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const item = drag.current;
    drag.current = null;
    if (!item) return;
    const { x, y } = percentAt(e);
    if (item.kind === 'asset') onMoveAsset?.(item.id, Math.round(x), Math.round(y));
    else {
      const plot = plots.find((p) => p._id === item.id);
      if (!plot) return;
      const gx = Math.min(gridCols - plot.gridW, Math.floor((x / 100) * gridCols));
      const gy = Math.min(gridRows - plot.gridH, Math.floor((y / 100) * gridRows));
      onMovePlot?.(plot, Math.max(0, gx), Math.max(0, gy));
    }
  };

  return (
    <div className="ft-panel overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-line dark:border-darkline">
        <div className="text-xs font-mono uppercase tracking-wider text-muted">
          {gridCols}×{gridRows} grid · {overlay}
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))} className="p-1.5 rounded border border-line dark:border-darkline" aria-label="Zoom out">
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-mono-num w-11 text-center">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(2, z + 0.2))} className="p-1.5 rounded border border-line dark:border-darkline" aria-label="Zoom in">
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={scroller}
        className="p-4 overflow-auto ft-grid-canvas h-[460px] cursor-grab"
        onPointerDown={(e) => {
          // Drag empty canvas to pan.
          if (drawing || (e.target as HTMLElement).closest('[data-item]') || !scroller.current) return;
          pan.current = { x: e.clientX, y: e.clientY, left: scroller.current.scrollLeft, top: scroller.current.scrollTop };
        }}
        onPointerMove={(e) => {
          if (!pan.current || !scroller.current) return;
          scroller.current.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
          scroller.current.scrollTop = pan.current.top - (e.clientY - pan.current.y);
        }}
        onPointerUp={() => (pan.current = null)}
        onPointerLeave={() => (pan.current = null)}
      >
        <div
          className={cn(
            'relative mx-auto rounded-md select-none bg-[#E6E1D3]/60 dark:bg-[#16271D]/80 border border-dashed border-olive/50',
            drawing && 'cursor-crosshair'
          )}
          style={{ width: BASE_W * zoom, height: BASE_H * zoom }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={drop}
          onClick={(e) => drawing && onAddBoundaryPoint?.(percentAt(e))}
        >
          <div
            className="grid w-full h-full gap-2 p-2"
            style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${gridRows}, minmax(0, 1fr))` }}
          >
            {plots.map((plot) => (
              <button
                key={plot._id}
                data-item
                type="button"
                draggable={Boolean(onMovePlot) && !drawing}
                onDragStart={() => (drag.current = { kind: 'plot', id: plot._id })}
                onClick={() => !drawing && onSelectPlot?.(plot)}
                aria-label={`${plot.name}, ${plot.cropName}, moisture ${plot.soilMoisture}%`}
                style={{
                  gridColumn: `${Math.min(gridCols, plot.gridX + 1)} / span ${Math.max(1, Math.min(gridCols - plot.gridX, plot.gridW))}`,
                  gridRow: `${Math.min(gridRows, plot.gridY + 1)} / span ${Math.max(1, Math.min(gridRows - plot.gridY, plot.gridH))}`,
                  backgroundColor: overlayColor(plot, overlay),
                }}
                className={cn(
                  'rounded-md p-2 text-left text-white flex flex-col justify-between overflow-hidden border-2 transition-colors duration-700',
                  selectedPlotId === plot._id ? 'border-lime ring-2 ring-forest' : 'border-white/40 hover:border-white'
                )}
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase truncate">{plot.name}</div>
                  <div className="text-sm font-heading font-bold truncate">{plot.cropName} · {plot.areaInAcres} ac</div>
                </div>
                <div className="space-y-0.5 text-[10px] font-mono-num">
                  <div className="truncate">{titleCase(plot.growthStage)} {plot.growthPercent.toFixed(1)}%</div>
                  <div className="h-1.5 bg-black/25 rounded-sm overflow-hidden">
                    <div className="h-full bg-lime" style={{ width: `${Math.min(100, plot.growthPercent)}%` }} />
                  </div>
                  <div className="truncate">
                    Moisture {plot.soilMoisture}% · {titleCase(plot.healthStatus)} · {plot.estimatedYieldKg.toLocaleString('en-IN')} kg
                  </div>
                </div>
              </button>
            ))}
          </div>

          {boundary.length > 0 && (
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
              <polygon points={boundary.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#183D2B" strokeWidth="2.5" strokeDasharray="7 4" vectorEffect="non-scaling-stroke" />
              {drawing && boundary.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="0.8" fill="#C7F36B" />)}
            </svg>
          )}

          {assets.map((asset) => {
            const Icon = asset.type === 'water_tank' || asset.type === 'pump' ? Droplets : asset.type === 'pipeline' ? Waypoints : asset.type === 'sensor' ? Radio : Wrench;
            return (
              <div
                key={asset.id}
                data-item
                draggable={Boolean(onMoveAsset) && !drawing}
                onDragStart={() => (drag.current = { kind: 'asset', id: asset.id })}
                title={`${asset.label} (${titleCase(asset.type)}) — drag to move`}
                style={{ left: `${asset.x}%`, top: `${asset.y}%` }}
                className={cn(
                  'absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 px-2 py-1 rounded-md border border-white text-[10px] font-medium cursor-move z-10',
                  asset.type === 'water_tank' || asset.type === 'pipeline' ? 'bg-[#2F7AB0] text-white' : 'bg-forest text-lime'
                )}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span className="whitespace-nowrap max-w-[90px] truncate">{asset.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="px-4 py-2.5 border-t border-line dark:border-darkline flex flex-wrap items-center gap-4 text-[11px] text-muted">
        {LEGENDS[overlay]?.map(([color, label]) => (
          <span key={label} className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm" style={{ background: color }} />
            {label}
          </span>
        )) ?? <span>Drag plots and components to rearrange. Drag empty ground to pan.</span>}
      </div>
    </div>
  );
}
