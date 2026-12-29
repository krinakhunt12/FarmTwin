import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  ArrowRight,
  BarChart3,
  ChevronDown,
  Cpu,
  DollarSign,
  Droplets,
  FlaskConical,
  Globe,
  Leaf,
  Radio,
  ShieldCheck,
  Sprout,
  ThermometerSun,
} from 'lucide-react';
import { DEMO_PLOTS, Farm3DScene } from '../components/Farm3DScene';
import { LandingSections } from '../components/LandingSections';
import { BrandMark, SimulatedBadge } from '../components/UI';
import { useUIStore } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { api } from '../services/api';

gsap.registerPlugin(ScrollTrigger);

const SUPPORTED_CROPS = [
  'Wheat', 'Rice', 'Cotton', 'Groundnut', 'Maize', 'Sugarcane', 'Potato',
  'Tomato', 'Onion', 'Bajra', 'Castor', 'Cumin', 'Soybean', 'Chilli',
];

const FAQS = [
  {
    q: 'Do I need physical IoT hardware to use FarmTwin?',
    a: 'No. FarmTwin ships with a coupled virtual IoT simulation engine that generates realistic, reproducible sensor telemetry (moisture, temperature, humidity, pH, NPK, light, rainfall, and tank levels) purely in software.',
  },
  {
    q: 'Are the yield estimates and prices scientifically validated?',
    a: 'No. Yield estimates use a transparent, configurable mathematical suitability model clearly labeled as heuristic estimates, and crop prices use editable illustrative defaults rather than live market feeds.',
  },
  {
    q: 'How does the What-If Farming Simulation Lab work?',
    a: 'It clones your farm’s baseline parameters into an isolated scenario sandbox. You can test droughts, +5°C warming, crop switches (e.g., Cotton to Groundnut), or drip irrigation upgrades without mutating your live farm.',
  },
  {
    q: 'Which languages and local area units are supported?',
    a: 'English, Hindi, and Gujarati are supported across the interface and knowledge center. Farms support Acres, Hectares, and configurable Gujarat Bigha conversions.',
  },
];

export function LandingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { language, setLanguage, lowPerf2D, setLowPerf2D } = useUIStore();
  const setSession = useAuthStore((s) => s.setSession);
  const pageRef = useRef<HTMLDivElement>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [demoLoading, setDemoLoading] = useState(false);

  // Live animated simulated reading preview on landing hero
  const [previewTemp, setPreviewTemp] = useState(29.4);
  const [previewMoist, setPreviewMoist] = useState(54.2);

  useEffect(() => {
    const id = setInterval(() => {
      setPreviewTemp((v) => Number((28.8 + Math.sin(Date.now() / 4000) * 1.4).toFixed(1)));
      setPreviewMoist((v) => Number((53.5 + Math.cos(Date.now() / 5000) * 2.1).toFixed(1)));
    }, 2500);
    return () => clearInterval(id);
  }, []);

  // Drives the hero field: crops grow, the sun moves and a shower passes now and then.
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const id = setInterval(() => setFrame((f) => f + 1), 900);
    return () => clearInterval(id);
  }, []);
  const heroPlots = DEMO_PLOTS.map((p) => ({ ...p, growthPercent: ((p.growthPercent + frame * 2 - 15) % 85) + 15 }));

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = gsap.context(() => {
      gsap.from('.ft-reveal', {
        y: 24,
        opacity: 0,
        duration: 0.65,
        stagger: 0.08,
        ease: 'power2.out',
        scrollTrigger: {
          trigger: '.ft-reveal-grid',
          start: 'top 82%',
          once: true,
        },
      });
    }, pageRef);
    return () => ctx.revert();
  }, []);

  const handleExploreDemo = async () => {
    setDemoLoading(true);
    try {
      const res = await api.post('/auth/login', {
        email: 'farmer@farmtwin.demo',
        password: 'FarmTwin@2026',
      });
      setSession(res.data.data.user, res.data.data.accessToken);
      navigate('/dashboard');
    } catch {
      navigate('/login');
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div ref={pageRef} className="min-h-screen bg-sand text-ink dark:bg-darkbg dark:text-[#EEF2EC]">
      {/* Navbar */}
      <header className="sticky top-0 z-40 bg-sand/95 dark:bg-darkbg/95 border-b border-line dark:border-darkline">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/">
            <BrandMark />
          </Link>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-muted dark:text-[#A9BCB0]">
            <a href="#how" className="hover:text-forest dark:hover:text-lime">How It Works</a>
            <a href="#capabilities" className="hover:text-forest dark:hover:text-lime">Capabilities</a>
            <a href="#whatif" className="hover:text-forest dark:hover:text-lime">What-If Lab</a>
            <a href="#crops" className="hover:text-forest dark:hover:text-lime">Crops</a>
            <a href="#faq" className="hover:text-forest dark:hover:text-lime">FAQ</a>
          </nav>
          <div className="flex items-center gap-2.5">
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en' | 'hi' | 'gu')}
              className="ft-input !w-auto !py-1.5 !px-2 text-xs font-mono uppercase"
              aria-label="Language"
            >
              <option value="en">EN</option>
              <option value="hi">HI</option>
              <option value="gu">GU</option>
            </select>
            <Link to="/login" className="ft-btn-secondary !py-2">Sign In</Link>
            <Link to="/register" className="ft-btn-primary !py-2 hidden sm:inline-flex">{t('createYourFarm')}</Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-16 lg:pt-16 lg:pb-24">
        <div className="grid lg:grid-cols-12 gap-10 items-center">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55 }}
            className="lg:col-span-6 space-y-6"
          >
            <div className="flex items-center gap-2.5 flex-wrap">
              <SimulatedBadge label="Precision AgTech SaaS" />
              <span className="ft-badge bg-white text-muted border-line">English · हिंदी · ગુજરાતી</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[58px] font-bold leading-[1.06] tracking-tight text-forest dark:text-white">
              {t('heroHeadline')}
            </h1>

            <p className="text-base sm:text-lg text-muted dark:text-[#A9BCB0] max-w-xl leading-relaxed">
              {t('heroSub')}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link to="/register" className="ft-btn-primary !px-6 !py-3 text-sm">
                {t('createYourFarm')}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <button
                type="button"
                onClick={handleExploreDemo}
                disabled={demoLoading}
                className="ft-btn-accent !px-6 !py-3 text-sm"
              >
                {demoLoading ? 'Launching Demo...' : t('exploreDemo')}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-4 border-t border-line dark:border-darkline max-w-lg">
              <div>
                <div className="font-mono-num text-xl font-semibold text-forest dark:text-lime">14+</div>
                <div className="text-xs text-muted">Crop profiles</div>
              </div>
              <div>
                <div className="font-mono-num text-xl font-semibold text-forest dark:text-lime">10</div>
                <div className="text-xs text-muted">Virtual IoT sensors</div>
              </div>
              <div>
                <div className="font-mono-num text-xl font-semibold text-forest dark:text-lime">INR</div>
                <div className="text-xs text-muted">Farm ROI tracking</div>
              </div>
            </div>
          </motion.div>

          {/* Interactive 3D Digital Twin Field */}
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="lg:col-span-6 relative"
          >
            {lowPerf2D ? (
              <div className="h-[390px] rounded-md border border-line bg-[#E9EFE2] p-6 grid grid-cols-2 gap-4">
                {[
                  { name: 'Plot A — Groundnut', color: '#738A52', moist: '56%', growth: '62%' },
                  { name: 'Plot B — Cotton', color: '#93AA8F', moist: '45%', growth: '48%' },
                  { name: 'Plot C — Cumin', color: '#A78A4F', moist: '39%', growth: '74%' },
                  { name: 'Plot D — Wheat', color: '#C9A227', moist: '61%', growth: '81%' },
                ].map((p) => (
                  <div key={p.name} style={{ backgroundColor: p.color }} className="rounded-md p-4 text-white flex flex-col justify-between">
                    <div className="font-heading font-semibold text-sm">{p.name}</div>
                    <div className="font-mono-num text-xs flex justify-between">
                      <span>Moist {p.moist}</span>
                      <span>{p.growth}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Farm3DScene height={390} plots={heroPlots} hour={8 + (frame % 20) * 0.5} raining={frame % 30 > 23} />
            )}

            {/* Floating telemetry indicators */}
            <div className="absolute top-3 left-3 bg-white dark:bg-darksurface border border-line dark:border-darkline rounded-md px-3 py-2 flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-water ft-pulse-dot" />
              <div>
                <div className="text-[10px] font-mono uppercase text-muted">Soil Moisture</div>
                <div className="font-mono-num text-sm font-semibold text-ink dark:text-white">{previewMoist}%</div>
              </div>
            </div>

            <div className="absolute top-3 right-3 bg-white dark:bg-darksurface border border-line dark:border-darkline rounded-md px-3 py-2 flex items-center gap-2.5">
              <ThermometerSun className="w-4 h-4 text-amber" />
              <div>
                <div className="text-[10px] font-mono uppercase text-muted">Air Temp</div>
                <div className="font-mono-num text-sm font-semibold text-ink dark:text-white">{previewTemp}°C</div>
              </div>
            </div>

            <div className="flex items-center justify-between mt-2.5 px-1 text-[11px] text-muted">
              <span>Interactive 3D twin preview (drag to orbit) · Simulated data</span>
              <button
                type="button"
                onClick={() => setLowPerf2D(!lowPerf2D)}
                className="underline hover:text-forest dark:hover:text-lime"
              >
                {lowPerf2D ? 'Switch to 3D View' : 'Use lightweight 2D'}
              </button>
            </div>
          </motion.div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how" className="bg-white dark:bg-darksurface border-y border-line dark:border-darkline py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="max-w-xl mb-10">
            <div className="text-xs font-mono uppercase tracking-[0.16em] text-olive dark:text-lime mb-2">Workflow</div>
            <h2 className="text-3xl font-bold text-ink dark:text-white">How FarmTwin Works</h2>
          </div>
          <div className="grid md:grid-cols-4 gap-5 ft-reveal-grid">
            {[
              { step: '01', title: 'Map Your Digital Farm', desc: 'Define acreage or Gujarat bigha conversion, soil type, irrigation setup, plots, tanks, and virtual sensor nodes.' },
              { step: '02', title: 'Stream Coupled IoT Data', desc: 'Watch temperature drive evaporation, rainfall restore moisture, and crop demand pull NPK in real time via Socket.IO.' },
              { step: '03', title: 'Run What-If Stress Tests', desc: 'Test droughts, heatwaves, crop switches, and drip upgrades inside isolated sandboxes before spending a rupee.' },
              { step: '04', title: 'Track ROI & Sustainability', desc: 'Manage expenses in INR, compare crop profitability, monitor water per kg of yield, and export PDF/CSV reports.' },
            ].map((item) => (
              <div key={item.step} className="ft-reveal p-5 rounded-md border border-line dark:border-darkline bg-sand/50 dark:bg-darkbg">
                <div className="font-mono-num text-xs font-semibold text-olive dark:text-lime mb-3">{item.step}</div>
                <h3 className="text-base font-semibold mb-2">{item.title}</h3>
                <p className="text-sm text-muted leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capabilities Bento */}
      <section id="capabilities" className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <div className="max-w-2xl mb-10">
          <div className="text-xs font-mono uppercase tracking-[0.16em] text-olive dark:text-lime mb-2">Platform Capabilities</div>
          <h2 className="text-3xl font-bold">Built Like Modern Environmental Telemetry Software</h2>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[
            { icon: Radio, title: 'Virtual IoT Engine', desc: 'Seeded PRNG simulation covering 10 coupled sensor types, diurnal curves, seasonal patterns, and fault injection.' },
            { icon: Sprout, title: '8-Stage Crop Lifecycle', desc: 'Tracks land preparation through harvesting with stress-adjusted timelines for 14 regional crops.' },
            { icon: Droplets, title: 'Smart Irrigation Planner', desc: 'Evapotranspiration-based water balance across drip, sprinkler, flood, and manual methods with waterlogging alerts.' },
            { icon: BarChart3, title: 'Explainable Yield Model', desc: 'Transparent mathematical factor breakdown with worst/expected/best ranges and pluggable ML adapter interface.' },
            { icon: DollarSign, title: 'INR Financial Management', desc: 'Expense tracking with receipt uploads, seasonal budgets, ROI, cost per acre/kg, and safe break-even analysis.' },
            { icon: Leaf, title: 'Sustainability Metrics', desc: 'Water savings against flood baseline, liters per kg yield, energy intensity, and documented scoring methodology.' },
          ].map((c) => {
            const Icon = c.icon;
            return (
              <div key={c.title} className="ft-panel p-6 flex flex-col gap-3">
                <div className="w-10 h-10 rounded-md bg-forest text-lime flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-semibold">{c.title}</h3>
                <p className="text-sm text-muted leading-relaxed">{c.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      <LandingSections />

      {/* What-If Feature Spotlight */}
      <section id="whatif" className="bg-forest text-white py-16 border-y border-forest-deep">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-5">
            <span className="ft-badge bg-forest-deep text-lime border-lime/40">Signature Feature</span>
            <h2 className="text-3xl sm:text-4xl font-bold leading-tight">What-If Farming Simulation Lab</h2>
            <p className="text-sm sm:text-base text-white/80 leading-relaxed max-w-lg">
              Clone any plot into an isolated sandbox and slide rainfall down 30%, heat up +5°C, switch from Cotton to Groundnut, or test drip irrigation — all without touching your live farm data.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <button type="button" onClick={handleExploreDemo} className="ft-btn-accent">
                <FlaskConical className="w-4 h-4" /> Try in Live Demo
              </button>
            </div>
          </div>
          <div className="lg:col-span-6 bg-forest-deep border border-white/15 rounded-md p-6 space-y-4">
            <div className="text-xs font-mono uppercase tracking-wider text-lime">Illustrative Comparison Preview</div>
            {[
              { label: 'Water Usage', base: '1,240 kL', mod: '690 kL', delta: '-44%', good: true },
              { label: 'Crop Stress Score', base: '42 / 100', mod: '19 / 100', delta: '-23 pts', good: true },
              { label: 'Est. Profit (INR)', base: '₹1,42,000', mod: '₹1,78,500', delta: '+₹36,500', good: true },
              { label: 'Sustainability Score', base: '58 / 100', mod: '84 / 100', delta: '+26 pts', good: true },
            ].map((r) => (
              <div key={r.label} className="flex items-center justify-between py-2.5 border-b border-white/10 last:border-0 text-sm">
                <span className="text-white/80">{r.label}</span>
                <div className="flex items-center gap-4 font-mono-num">
                  <span className="text-white/50 line-through text-xs">{r.base}</span>
                  <span className="text-white font-semibold">{r.mod}</span>
                  <span className="text-lime text-xs font-semibold w-16 text-right">{r.delta}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Supported Crops */}
      <section id="crops" className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <div className="text-xs font-mono uppercase tracking-[0.16em] text-olive dark:text-lime mb-2">Agronomy Database</div>
            <h2 className="text-3xl font-bold">14 Supported Regional Crops</h2>
          </div>
          <span className="text-xs text-muted">Illustrative defaults tailored to Indian &amp; Gujarat farming belts</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-3">
          {SUPPORTED_CROPS.map((crop) => (
            <div key={crop} className="ft-panel px-3 py-3 text-center text-sm font-medium hover:border-forest dark:hover:border-lime transition-colors">
              {crop}
            </div>
          ))}
        </div>
      </section>

      {/* Technology Strip */}
      <section className="bg-white dark:bg-darksurface border-y border-line dark:border-darkline py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid md:grid-cols-3 gap-6">
          <div className="flex items-start gap-3">
            <Cpu className="w-5 h-5 text-forest dark:text-lime shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold">Strict TypeScript Monorepo</h3>
              <p className="text-xs text-muted mt-1">Shared types, Zod validation, and pure deterministic simulation engine powering both React and Express.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-forest dark:text-lime shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold">Role-Based Security &amp; Ownership</h3>
              <p className="text-xs text-muted mt-1">HTTP-only refresh rotation, RBAC (Farmer, Expert, Admin), NoSQL sanitization, rate limits, and authenticated Socket.IO rooms.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Globe className="w-5 h-5 text-forest dark:text-lime shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold">Multilingual &amp; Accessible</h3>
              <p className="text-xs text-muted mt-1">Built with English, Hindi, and Gujarati typography, dark mode, keyboard navigation, and reduced-motion support.</p>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="max-w-4xl mx-auto px-4 sm:px-6 py-16">
        <h2 className="text-3xl font-bold mb-8 text-center">Frequently Asked Questions</h2>
        <div className="space-y-3">
          {FAQS.map((item, idx) => (
            <div key={item.q} className="ft-panel overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="w-full px-5 py-4 flex items-center justify-between text-left text-sm font-semibold"
              >
                <span>{item.q}</span>
                <ChevronDown className={`w-4 h-4 text-muted transition-transform ${openFaq === idx ? 'rotate-180' : ''}`} />
              </button>
              {openFaq === idx && (
                <div className="px-5 pb-4 text-sm text-muted leading-relaxed border-t border-line dark:border-darkline pt-3">
                  {item.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-forest text-white/80 py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <BrandMark light />
          <div className="text-xs max-w-xl leading-relaxed">
            Demo Disclaimer: All telemetry, weather fallbacks, yield projections, and financial comparisons are simulated/illustrative models designed for planning and education. Always consult qualified local agronomists before making real-world field decisions.
          </div>
          <div className="text-xs font-mono text-lime">© {new Date().getFullYear()} FarmTwin</div>
        </div>
      </footer>
    </div>
  );
}
