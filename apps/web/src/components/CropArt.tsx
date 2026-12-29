/** Original flat illustrations per crop family, drawn in SVG (no third-party images). */
const SHAPE: Record<string, 'ear' | 'boll' | 'pod' | 'cane' | 'tuber' | 'fruit' | 'cob' | 'umbel'> = {
  Wheat: 'ear', Rice: 'ear', Bajra: 'cob', Maize: 'cob', Sugarcane: 'cane', Cotton: 'boll', Groundnut: 'pod', Soybean: 'pod',
  Potato: 'tuber', Onion: 'tuber', Tomato: 'fruit', Chilli: 'fruit', Castor: 'fruit', Cumin: 'umbel',
};

export function CropArt({ name, color = '#738A52', imageUrl, growth = 100, size = 48 }: {
  name: string; color?: string; imageUrl?: string; growth?: number; size?: number;
}) {
  if (imageUrl) return <img src={imageUrl} alt={name} width={size} height={size} className="rounded-md object-cover shrink-0" />;
  const shape = SHAPE[name] ?? 'pod';
  // Plants grow from the soil line; produce appears once flowering starts.
  const scale = 0.3 + Math.min(100, growth) * 0.007;
  const produce = growth >= 48;
  const dots = (points: Array<[number, number]>, r: number, fill: string) => points.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill={fill} />);
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label={`${name} illustration`} className="shrink-0 rounded-md bg-sand dark:bg-darkbg">
      <rect x="4" y="40" width="40" height="4" rx="2" fill="#8A6F4A" />
      <g style={{ transform: `scale(${scale})`, transformOrigin: '24px 40px', transition: 'transform .7s ease' }}>
        <path d="M24 40V12" stroke="#4F6B33" strokeWidth={shape === 'cane' ? 5 : 2.5} strokeLinecap="round" />
        <path d="M24 32C15 32 11 26 11 21c8 0 13 4 13 11Zm0-6c9 0 13-6 13-11-8 0-13 4-13 11Z" fill="#738A52" />
        {produce && shape === 'ear' && dots([[24, 8], [20, 12], [28, 12], [21, 17], [27, 17]], 3, color)}
        {produce && shape === 'cob' && <ellipse cx="24" cy="12" rx="5" ry="10" fill={color} />}
        {produce && shape === 'boll' && dots([[18, 14], [30, 14], [24, 9]], 5, '#FFFFFF')}
        {produce && shape === 'pod' && dots([[17, 34], [31, 34], [20, 38], [28, 38]], 3.2, color)}
        {produce && shape === 'tuber' && dots([[18, 39], [30, 39], [24, 37]], 4.5, color)}
        {produce && shape === 'fruit' && dots([[17, 20], [31, 25], [27, 12]], 4.5, color)}
        {produce && shape === 'umbel' && dots([[16, 12], [21, 8], [27, 8], [32, 12], [24, 13]], 2.4, color)}
        {produce && shape === 'cane' && <path d="M21 34h6M21 26h6M21 18h6" stroke={color} strokeWidth="2" />}
      </g>
    </svg>
  );
}
