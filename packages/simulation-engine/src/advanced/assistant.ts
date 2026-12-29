/** Voice command parsing (English, Hindi, Gujarati) and keyword retrieval. Pure and testable. */
export type VoiceLanguage = 'en' | 'hi' | 'gu';

export type VoiceIntent =
  | { type: 'show_farm'; crop: string | null }
  | { type: 'soil_moisture' }
  | { type: 'irrigation_schedule' }
  | { type: 'compare_yields' }
  | { type: 'farm_summary' }
  | { type: 'add_expense'; amount: number; category: string }
  | { type: 'create_task'; title: string }
  | { type: 'navigate'; path: string }
  | { type: 'unknown' };

/** Converts Devanagari and Gujarati digits to ASCII. */
export const asciiDigits = (text: string) =>
  text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0x0ae6));

const CROP_WORDS: Array<[RegExp, string]> = [
  [/cotton|कपास|કપાસ/, 'Cotton'], [/wheat|गेहूं|गेहूँ|ઘઉં/, 'Wheat'], [/groundnut|peanut|मूंगफली|મગફળી/, 'Groundnut'], [/rice|paddy|धान|चावल|ડાંગર|ચોખા/, 'Rice'],
  [/maize|corn|मक्का|મકાઈ/, 'Maize'], [/bajra|millet|बाजरा|બાજરી/, 'Bajra'], [/onion|प्याज|ડુંગળી/, 'Onion'], [/potato|आलू|બટાકા/, 'Potato'],
  [/tomato|टमाटर|ટામેટા/, 'Tomato'], [/cumin|जीरा|જીરું/, 'Cumin'], [/castor|अरंडी|એરંડા/, 'Castor'], [/sugarcane|गन्ना|શેરડી/, 'Sugarcane'],
];

const PAGES: Array<[RegExp, string]> = [
  [/dashboard|डैशबोर्ड|ડેશબોર્ડ/, '/dashboard'], [/weather|मौसम|હવામાન/, '/weather'], [/expense|खर्च|ખર્ચ/, '/expenses'], [/task|कार्य|काम|કાર્ય|કામ/, '/tasks'],
  [/sensor|सेंसर|સેન્સર/, '/sensors'], [/report|रिपोर्ट|રિપોર્ટ/, '/reports'], [/market|बाज़ार|बाजार|બજાર/, '/market'], [/risk|जोखिम|જોખમ/, '/risks'],
  [/scheme|योजना|યોજના/, '/schemes'], [/inventory|भंडार|સ્ટોક/, '/inventory'],
];

const EXPENSE_CATEGORY: Array<[RegExp, string]> = [
  [/seed|बीज|બીજ|બિયારણ/, 'seeds'], [/fertili[sz]er|खाद|ખાતર/, 'fertilizers'], [/labou?r|मज़दूरी|मजदूरी|મજૂરી/, 'labour'], [/diesel|fuel|डीज़ल|डीजल|ડીઝલ/, 'machinery'],
  [/electricity|बिजली|વીજળી/, 'electricity'], [/transport|ढुलाई|પરિવહન/, 'transportation'], [/water|irrigation|सिंचाई|પિયત|સિંચાઈ/, 'irrigation'],
];

export function parseVoiceCommand(input: string): VoiceIntent {
  const text = asciiDigits(input).toLowerCase().replace(/(\d),(?=\d)/g, '$1').trim();
  const crop = CROP_WORDS.find(([re]) => re.test(text))?.[1] ?? null;
  const amount = Number(/\d+(\.\d+)?/.exec(text)?.[0] ?? NaN);

  if (/(add|record|log|जोड़|दर्ज|ઉમેર|નોંધ)/.test(text) && /(expense|rupees|rs\b|₹|खर्च|रुपये|रुपए|ખર્ચ|રૂપિયા)/.test(text) && amount > 0) {
    return { type: 'add_expense', amount, category: EXPENSE_CATEGORY.find(([re]) => re.test(text))?.[1] ?? 'other' };
  }
  const task = /(?:create|add|new)\s+(?:a\s+)?task\s*(?:to|for|:)?\s*(.+)/.exec(text) ?? /(?:कार्य|काम|કાર્ય|કામ)\s*(?:जोड़ें|जोड़ो|बनाएं|बनाओ|ઉમેરો|બનાવો)\s*:?\s*(.+)/.exec(text);
  if (task?.[1]) return { type: 'create_task', title: task[1].trim() };
  if (/compare|तुलना|સરખામણી|સરખાવ/.test(text) && /yield|crop|उपज|पैदावार|फसल|ઉપજ|પાક|ઉત્પાદન/.test(text)) return { type: 'compare_yields' };
  if (/moisture|नमी|ભેજ/.test(text)) return { type: 'soil_moisture' };
  if (/irrigation|water schedule|सिंचाई|પિયત|સિંચાઈ/.test(text)) return { type: 'irrigation_schedule' };
  if (/summary|summari[sz]e|how is my farm|सारांश|हाल|સારાંશ/.test(text)) return { type: 'farm_summary' };
  if (crop && /show|open|दिखा|खोल|બતાવ|ખોલ/.test(text)) return { type: 'show_farm', crop };
  const page = PAGES.find(([re]) => re.test(text));
  if (page && /show|open|go|दिखा|खोल|जाओ|બતાવ|ખોલ|જાઓ/.test(text)) return { type: 'navigate', path: page[1] };
  if (/farm|खेत|ખેતર/.test(text) && /show|open|दिखा|बता|खोल|બતાવ|ખોલ/.test(text)) return { type: 'show_farm', crop };
  return { type: 'unknown' };
}

const STOP = new Set(['the', 'and', 'for', 'are', 'how', 'what', 'why', 'can', 'will', 'with', 'from', 'this', 'that', 'does', 'much', 'many', 'which', 'your', 'crop', 'farm', 'should']);
export const keywords = (text: string) => [...new Set(text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)))];

/** Ranks documents by how many query words they contain, weighting titles. */
export function retrieve<T extends { title: string; body: string }>(query: string, documents: T[], limit = 3): T[] {
  const words = keywords(query);
  return documents
    .map((d) => ({ d, score: words.reduce((s, w) => s + (d.title.toLowerCase().includes(w) ? 3 : 0) + (d.body.toLowerCase().includes(w) ? 1 : 0), 0) }))
    .filter((x) => x.score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.d);
}
