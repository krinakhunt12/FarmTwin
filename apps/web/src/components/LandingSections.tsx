import { useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Droplets, Radio, Sprout, Wallet } from 'lucide-react';
import { CropArt } from './CropArt';
import { formatInr } from '../utils/format';

function Section({ id, eyebrow, title, text, children, flip }: {
  id: string; eyebrow: string; title: string; text: string; children: ReactNode; flip?: boolean;
}) {
  return (
    <motion.section id={id} initial={{ opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-80px' }} transition={{ duration: 0.5 }}
      className="max-w-7xl mx-auto px-4 sm:px-6 py-14 grid lg:grid-cols-2 gap-10 items-center border-b border-line dark:border-darkline">
      <div className={flip ? 'lg:order-2' : ''}>
        <div className="text-xs font-mono uppercase tracking-[0.16em] text-olive dark:text-lime mb-2">{eyebrow}</div>
        <h2 className="text-3xl font-bold mb-3">{title}</h2>
        <p className="text-muted leading-relaxed max-w-lg">{text}</p>
      </div>
      <div className="ft-panel p-5">{children}</div>
    </motion.section>
  );
}

const PREVIEW = [
  { name: 'North block', crop: 'Groundnut', color: '#8A6F38', span: 'col-span-2 row-span-2' },
  { name: 'East strip', crop: 'Cotton', color: '#6F876B', span: 'col-span-2' },
  { name: 'Well side', crop: 'Cumin', color: '#776A45', span: '' },
  { name: 'South field', crop: 'Wheat', color: '#9C7C12', span: '' },
];

export function LandingSections() {
  const [plot, setPlot] = useState(PREVIEW[0]);
  const [moisture, setMoisture] = useState(38);
  const [rainfall, setRainfall] = useState(100);
  const [cost, setCost] = useState(48000);
  const yieldKg = Math.round(3200 * (0.55 + 0.45 * Math.min(1, rainfall / 100)));
  const revenue = yieldKg * 63;
  const need = Math.max(0, 62 - moisture);

  return (
    <>
      <Section id="preview" eyebrow="Digital farm preview" title="Your field, plot by plot" text="Lay out plots on a grid, give each a crop, and watch its moisture, growth and health change on its own. Choose a plot to try it.">
        <div className="grid grid-cols-4 grid-rows-2 gap-2 h-52">
          {PREVIEW.map((p) => (
            <button key={p.name} type="button" aria-pressed={plot === p} onClick={() => setPlot(p)} style={{ background: p.color }}
              className={`${p.span} rounded-md p-3 text-left text-white text-xs border-2 ${plot === p ? 'border-lime' : 'border-transparent'}`}>
              <strong className="block">{p.crop}</strong>{p.name}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 mt-4 text-sm"><CropArt name={plot.crop} color={plot.color} /> {plot.name}: {plot.crop}</div>
      </Section>

      <Section id="iot" flip eyebrow="Virtual IoT" title="Sensors without hardware" text="Ten simulated sensor types react to each other: heat speeds evaporation, rain refills the soil, growing crops draw water and nutrients. Every value is labelled as simulated.">
        <ul className="grid grid-cols-2 gap-2 text-sm">
          {['Soil moisture', 'Soil temperature', 'Air temperature', 'Humidity', 'Soil pH', 'NPK', 'Light', 'Rainfall', 'Water tank', 'Water flow'].map((s, i) => (
            <li key={s} className="flex items-center gap-2 p-2 rounded border border-line dark:border-darkline">
              <Radio className="w-4 h-4 text-water animate-pulse" style={{ animationDelay: `${i * 0.2}s` }} /> {s}
            </li>
          ))}
        </ul>
      </Section>

      <Section id="irrigation" eyebrow="Irrigation planning" title="Water when the soil asks for it" text="A water-balance estimate weighs moisture, growth stage, soil, forecast rain and what is left in the tank. Drag the moisture slider to see it respond.">
        <label className="text-sm block">Soil moisture <span className="font-mono-num">{moisture}%</span>
          <input type="range" min="15" max="85" value={moisture} onChange={(e) => setMoisture(Number(e.target.value))} className="w-full accent-water" />
        </label>
        <div className="h-4 my-3 rounded bg-sand-dark dark:bg-[#23362B] overflow-hidden"><div className="h-full bg-water transition-[width] duration-500" style={{ width: `${moisture}%` }} /></div>
        <p className="flex items-center gap-2 text-sm font-medium"><Droplets className="w-4 h-4 text-water" />
          {moisture > 75 ? 'Waterlogging risk: hold irrigation.' : need ? `Irrigate about ${Math.round(need * 2.8)} kL on a 1-acre plot.` : 'No irrigation needed today.'}
        </p>
        <p className="text-[11px] text-muted mt-1">Illustrative estimate.</p>
      </Section>

      <Section id="yield" flip eyebrow="Yield estimation" title="Ranges with reasons, not a single guess" text="A configurable model shows worst, expected and best cases and lists every factor behind them. It is a heuristic, not a validated prediction.">
        <label className="text-sm block">Season rainfall <span className="font-mono-num">{rainfall}%</span> of normal
          <input type="range" min="30" max="120" value={rainfall} onChange={(e) => setRainfall(Number(e.target.value))} className="w-full accent-water" />
        </label>
        <dl className="grid grid-cols-3 gap-2 mt-4 text-center">
          {([['Worst', 0.82], ['Expected', 1], ['Best', 1.14]] as const).map(([label, factor]) => (
            <div key={label} className="rounded border border-line dark:border-darkline p-3">
              <dt className="text-xs text-muted flex items-center justify-center gap-1"><Sprout className="w-3 h-3" />{label}</dt>
              <dd className="font-mono-num font-semibold">{Math.round(yieldKg * factor).toLocaleString('en-IN')} kg</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="finance" eyebrow="Financial management" title="Know the break-even before harvest" text="Record expenses in rupees, set budgets, attach receipts and compare crops on profit, water and investment.">
        <label className="text-sm block">Season cost <span className="font-mono-num">{formatInr(cost)}</span>
          <input type="range" min="10000" max="200000" step="1000" value={cost} onChange={(e) => setCost(Number(e.target.value))} className="w-full accent-forest" />
        </label>
        <p className="flex items-center gap-2 mt-4 text-sm"><Wallet className="w-4 h-4 text-olive" /> Break-even price <strong className="font-mono-num">₹{(cost / yieldKg).toFixed(2)}/kg</strong></p>
        <p className="text-sm mt-1">Profit at ₹63/kg: <strong className={`font-mono-num ${revenue < cost ? 'text-danger' : ''}`}>{formatInr(revenue - cost)}</strong></p>
        <p className="text-[11px] text-muted mt-1">Sample price, not a market quote.</p>
      </Section>
    </>
  );
}
