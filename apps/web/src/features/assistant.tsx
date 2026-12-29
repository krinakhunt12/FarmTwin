import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Mic } from 'lucide-react';
import { parseVoiceCommand } from '@farmtwin/simulation-engine';
import { InlineBanner, PageHeader, Panel, SimulatedBadge } from '../components/UI';
import { api } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { useFarm } from '../hooks/useFarm';
import { cn, formatNumber, titleCase } from '../utils/format';
import { FarmGate, Tag, useAction, useRecords, type Row } from './Records';
import { usePlotOptions, usePlots } from './shared';
import { Chat } from './chat';
import { canListen, listen, speak, speechLang, type Language } from './speech';

export function CopilotPage() {
  const { data: status } = useQuery({ queryKey: ['copilot-status'], queryFn: async () => (await api.get('/copilot/status')).data.data as Row });
  return (
    <FarmGate>{(farmId) => (
      <div className="space-y-5">
        <PageHeader title="FarmTwin AI" description="Ask about the selected farm's crops, readings, expenses and simulations." badge={<SimulatedBadge label="Simulated data" />} />
        {status && !status.provider && <InlineBanner tone="info">No language model is configured, so answers come from FarmTwin's built-in rules (English). Set LLM_PROVIDER on the server to add one.</InlineBanner>}
        <Panel title="Conversation"><Chat farmId={farmId} /></Panel>
      </div>
    )}</FarmGate>
  );
}

/* ───────────── Voice ───────────── */
const SAY = {
  en: { moisture: 'Average soil moisture is', none: 'No irrigation is scheduled.', scheduled: 'Scheduled irrigation', yields: 'Estimated yields', summary: (n: number, m: number, t: number) => `${n} plots. Average moisture ${m} percent. Tank ${t} percent.`, confirmExpense: (a: number) => `Add an expense of ${a} rupees?`, confirmTask: (t: string) => `Create the task "${t}"?`, unknown: 'I did not understand that. Try "What is today\'s soil moisture?"', done: 'Done.', cancelled: 'Cancelled. Nothing was saved.', opening: 'Opening.' },
  hi: { moisture: 'औसत मिट्टी की नमी है', none: 'कोई सिंचाई निर्धारित नहीं है।', scheduled: 'निर्धारित सिंचाई', yields: 'अनुमानित उपज', summary: (n: number, m: number, t: number) => `${n} खेत के टुकड़े। औसत नमी ${m} प्रतिशत। टंकी ${t} प्रतिशत।`, confirmExpense: (a: number) => `${a} रुपये का खर्च जोड़ें?`, confirmTask: (t: string) => `कार्य "${t}" बनाएं?`, unknown: 'समझ नहीं आया। पूछिए "आज मिट्टी की नमी कितनी है?"', done: 'हो गया।', cancelled: 'रद्द किया गया। कुछ सहेजा नहीं गया।', opening: 'खोल रहा है।' },
  gu: { moisture: 'સરેરાશ જમીનનો ભેજ છે', none: 'કોઈ પિયત નક્કી નથી.', scheduled: 'નક્કી કરેલ પિયત', yields: 'અંદાજિત ઉપજ', summary: (n: number, m: number, t: number) => `${n} પ્લોટ. સરેરાશ ભેજ ${m} ટકા. ટાંકી ${t} ટકા.`, confirmExpense: (a: number) => `${a} રૂપિયાનો ખર્ચ ઉમેરવો?`, confirmTask: (t: string) => `કાર્ય "${t}" બનાવવું?`, unknown: 'સમજાયું નહીં. પૂછો "આજે જમીનનો ભેજ કેટલો છે?"', done: 'થઈ ગયું.', cancelled: 'રદ કર્યું. કંઈ સાચવ્યું નથી.', opening: 'ખોલી રહ્યું છે.' },
};

function Voice({ farmId }: { farmId: string }) {
  const navigate = useNavigate();
  const run = useAction();
  const plots = usePlots(farmId);
  const tank = Math.round((useFarm(farmId).data as Row | undefined)?.currentTankLevelPercent ?? 0);
  const { data: schedules = [] } = useRecords<Row[]>('/irrigation/schedules', farmId);
  const userLanguage = useAuthStore((s) => s.user?.language) as Language | undefined;
  const [language, setLanguage] = useState<Language>(userLanguage ?? 'en');
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [reply, setReply] = useState('');
  const [pending, setPending] = useState<{ question: string; action: Row } | null>(null);
  const say = SAY[language];
  const answer = (message: string) => { setReply(message); speak(message, speechLang[language]); };
  const average = () => (plots.length ? Math.round(plots.reduce((s, p) => s + p.soilMoisture, 0) / plots.length) : 0);

  const handle = (input: string) => {
    setPending(null);
    const intent = parseVoiceCommand(input);
    if (intent.type === 'soil_moisture') answer(`${say.moisture} ${average()}%. ${plots.map((p) => `${p.name} ${Math.round(p.soilMoisture)}%`).join(', ')}`);
    else if (intent.type === 'irrigation_schedule') {
      const next = schedules.filter((s) => s.status === 'scheduled').slice(0, 5);
      answer(next.length ? `${say.scheduled}: ${next.map((s) => `${new Date(s.scheduledAt).toLocaleString(speechLang[language])}, ${formatNumber(s.volumeLiters)} L`).join('; ')}` : say.none);
    } else if (intent.type === 'compare_yields') answer(`${say.yields}: ${[...plots].sort((a, b) => b.estimatedYieldKg - a.estimatedYieldKg).map((p) => `${p.name} (${p.cropName}) ${Math.round(p.estimatedYieldKg)} kg`).join(', ')}`);
    else if (intent.type === 'farm_summary') answer(say.summary(plots.length, average(), tank));
    else if (intent.type === 'show_farm') { answer(say.opening); navigate(`/farms/${farmId}`); }
    else if (intent.type === 'navigate') { answer(say.opening); navigate(intent.path); }
    else if (intent.type === 'add_expense') {
      const question = say.confirmExpense(intent.amount);
      setPending({ question, action: { type: 'add_expense', params: { amount: intent.amount, category: intent.category, description: input.slice(0, 200) } } });
      answer(question);
    } else if (intent.type === 'create_task') {
      const question = say.confirmTask(intent.title);
      setPending({ question, action: { type: 'create_task', params: { title: intent.title } } });
      answer(question);
    } else answer(say.unknown);
  };

  const confirmPending = () => {
    const action = pending!.action;
    setPending(null);
    void run(async () => { await api.post('/copilot/actions', { farmId, action, confirmed: true }); answer(say.done); });
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Voice Assistant" description="Speak or type in English, Hindi or Gujarati. Nothing is saved without your confirmation." />
      {!canListen() && <InlineBanner tone="info">This browser cannot listen. Type your command below.</InlineBanner>}
      <Panel title="Command">
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); handle(text); }}>
          <select aria-label="Language" className="ft-input !w-auto" value={language} onChange={(e) => setLanguage(e.target.value as Language)}><option value="en">English</option><option value="hi">हिन्दी</option><option value="gu">ગુજરાતી</option></select>
          <input className="ft-input flex-1 min-w-[12rem]" aria-label="Command" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a farming expense of 500 rupees" />
          <button type="button" aria-label="Start listening" className={cn('ft-btn-secondary !p-2', listening && 'border-danger')} onClick={() => { setListening(true); listen(speechLang[language], (t) => { setText(t); handle(t); }, () => setListening(false)); }}><Mic className="w-4 h-4" /></button>
          <button type="submit" className="ft-btn-primary" disabled={!text.trim()}>Run</button>
        </form>
        {reply && <p className="mt-4 text-sm" role="status">{reply}</p>}
        {pending && (
          <div className="flex gap-2 mt-3">
            <button type="button" className="ft-btn-primary" onClick={confirmPending}>Confirm</button>
            <button type="button" className="ft-btn-secondary" onClick={() => { setPending(null); answer(say.cancelled); }}>Cancel</button>
          </div>
        )}
      </Panel>
    </div>
  );
}
export const VoicePage = () => <FarmGate>{(id) => <Voice farmId={id} />}</FarmGate>;

/* ───────────── Disease detection ───────────── */
function LeafImage({ id }: { id: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let url = '';
    void api.get(`/disease/${id}/image`, { responseType: 'blob' }).then((r) => { url = URL.createObjectURL(r.data); setSrc(url); });
    return () => URL.revokeObjectURL(url);
  }, [id]);
  return src ? <img src={src} alt="Uploaded leaf" loading="lazy" className="w-32 h-32 object-cover rounded-md" /> : null;
}

function Disease({ farmId }: { farmId: string }) {
  const run = useAction();
  const role = useAuthStore((s) => s.user?.role);
  const plots = usePlotOptions(farmId);
  const { data: rows = [] } = useRecords<Row[]>('/disease', farmId);
  const { data: status } = useQuery({ queryKey: ['disease-status'], queryFn: async () => (await api.get('/disease/status')).data.data as Row });
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [form, setForm] = useState({ cropName: 'Cotton', plotId: '' });
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const upload = () => void run(async () => {
    const body = new FormData();
    body.set('farmId', farmId);
    body.set('cropName', form.cropName);
    body.set('plotId', form.plotId);
    body.set('image', file!);
    await api.post('/disease', body, { headers: { 'Content-Type': 'multipart/form-data' } });
    setFile(null);
  }, 'Photo saved.');
  return (
    <div className="space-y-5">
      <PageHeader title="Crop Disease Check" description="Photograph a leaf, tag the plot and keep a history." />
      {status && !status.modelAvailable && <InlineBanner tone="warning">No disease model is connected. Photos are stored and can be sent to an expert, but no prediction is made.</InlineBanner>}
      <Panel title="New check">
        <div className="grid sm:grid-cols-4 gap-3 items-end">
          <label className="text-xs">Upload photo<input type="file" accept="image/png,image/jpeg,image/webp" className="ft-input block" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <label className="text-xs">Use camera<input type="file" accept="image/*" capture="environment" className="ft-input block" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <label className="text-xs">Crop<select className="ft-input block" value={form.cropName} onChange={(e) => setForm({ ...form, cropName: e.target.value })}>{['Cotton', 'Wheat', 'Rice', 'Groundnut', 'Tomato', 'Potato', 'Maize', 'Chilli', 'Onion', 'Soybean'].map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="text-xs">Affected plot<select className="ft-input block" value={form.plotId} onChange={(e) => setForm({ ...form, plotId: e.target.value })}><option value="">—</option>{plots.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
        </div>
        {preview && <img src={preview} alt="Preview of the selected photo" className="max-h-56 rounded-md mt-3" />}
        <button type="button" className="ft-btn-primary mt-3" disabled={!file} onClick={upload}>Analyse photo</button>
      </Panel>
      <Panel title="Demonstration mode" subtitle="Fixed sample results, for learning how results look. They are not predictions about your crop.">
        <div className="flex flex-wrap gap-2">{['rust', 'blight', 'healthy'].map((s) => <button key={s} type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(() => api.post('/disease/demo', { farmId, sample: s }))}>Sample: {titleCase(s)}</button>)}</div>
      </Panel>
      {rows.map((r) => (
        <Panel key={r._id} title={`${r.cropName} · ${new Date(r.createdAt).toLocaleString('en-IN')}`}
          actions={<Tag tone={r.mode === 'demo' ? 'warn' : r.mode === 'model' ? 'good' : 'muted'}>{r.mode === 'demo' ? 'SAMPLE DATA' : r.mode === 'model' ? r.modelName : 'No model'}</Tag>}>
          <div className="flex flex-wrap gap-4">
            {r.hasImage && <LeafImage id={r._id} />}
            <div className="flex-1 min-w-[14rem] text-sm">
              {r.uncertain && r.predictions.length > 0 && <p className="text-amber font-semibold">Uncertain result. Ask an expert to verify.</p>}
              {r.predictions.length === 0 && <p>No classification was made.</p>}
              {r.predictions.map((p: Row, i: number) => (
                <div key={p.label} className="mb-2"><strong>{p.label}</strong> — {Math.round(p.confidence * 100)}% model confidence
                  {i === 0 && <><p className="text-xs">{p.description}</p><p className="text-xs text-muted">Look for: {p.symptoms}</p></>}
                </div>
              ))}
              {r.reviewStatus === 'reviewed' && <InlineBanner tone="info">Expert: {r.reviewNote}</InlineBanner>}
              <div className="flex flex-wrap gap-2 mt-2">
                {r.mode !== 'demo' && r.reviewStatus === 'none' && <button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(() => api.post(`/disease/${r._id}/request-review`), 'Review requested.')}>Request expert review</button>}
                {r.reviewStatus === 'requested' && <Tag tone="warn">Awaiting expert</Tag>}
                {role !== 'farmer' && r.reviewStatus === 'requested' && <button type="button" className="ft-btn-primary !py-1 !text-xs" onClick={() => { const note = prompt('Expert assessment'); if (note) void run(() => api.post(`/disease/${r._id}/review`, { note })); }}>Write review</button>}
                <button type="button" className="text-xs text-danger underline" onClick={() => confirm('Delete this record?') && void run(() => api.delete(`/disease/${r._id}`))}>Delete</button>
              </div>
            </div>
          </div>
        </Panel>
      ))}
    </div>
  );
}
export const DiseasePage = () => <FarmGate>{(id) => <Disease farmId={id} />}</FarmGate>;
