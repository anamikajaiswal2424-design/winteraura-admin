/**
 * Site settings managed from the Admin Panel (/admin).
 *
 * Priority order (highest first):
 *   1. Value saved from the Admin Panel  -> MongoDB `site_settings` doc {_id:'config'}
 *   2. Vercel / host environment variable (old setup keeps working as fallback)
 *   3. Default value listed below
 *
 * Only ONE bootstrap value still has to live in Vercel env: MONGODB_URI.
 * It is needed to *reach* the database where the panel settings are stored,
 * so it cannot itself be stored in that database.
 */
import { mongoDb } from './mongo.js';

export const SETTINGS_SPEC = [
  // ---- Payment ----
  { key: 'PAYMENT_ENABLED', group: 'Payment (UPI)', label: 'Payment ON / OFF', type: 'boolean', secret: false,
    help: 'ON karne par hi customer payment kar payega. Pehle UPI ID aur MongoDB test karke hi ON karein.', placeholder: 'false' },
  { key: 'PAYTM_UPI_ID', group: 'Payment (UPI)', label: 'UPI ID (Paytm / koi bhi UPI)', type: 'text', secret: false,
    help: 'Paise isi UPI ID par aayenge, jaise yourname@paytm ya 98xxxxxx@upi', placeholder: 'example@paytm' },
  { key: 'PAYTM_MERCHANT_NAME', group: 'Payment (UPI)', label: 'Merchant / Shop ka Naam (Paytm)', type: 'text', secret: false,
    help: 'Payment app me customer ko ye naam dikhega.', placeholder: 'WinterAura' },
  { key: 'PHONEPE_MERCHANT_NAME', group: 'Payment (UPI)', label: 'Merchant Naam (PhonePe)', type: 'text', secret: false,
    help: 'Khali chhoda to Paytm wala naam use hoga.', placeholder: 'WinterAura' },

  // ---- Meta / Facebook ----
  { key: 'META_PIXEL_ID', group: 'Meta / Facebook Ads', label: 'Meta Pixel ID', type: 'text', secret: false,
    help: 'Sirf number, jaise 1063264713385866', placeholder: '1063264713385866' },
  { key: 'META_CAPI_ACCESS_TOKEN', group: 'Meta / Facebook Ads', label: 'Meta CAPI Access Token', type: 'secret', secret: true,
    help: 'Facebook Events Manager se milta hai. Ye secret hai, kisi ke saath share na karein.', placeholder: 'EAA...' },
  { key: 'META_GRAPH_API_VERSION', group: 'Meta / Facebook Ads', label: 'Meta Graph API Version', type: 'text', secret: false,
    help: 'Khali chhoda to v25.0 use hoga.', placeholder: 'v25.0' },

  // ---- Google Ads ----
  { key: 'GOOGLE_TAG_ID', group: 'Google Ads', label: 'Google Tag ID', type: 'text', secret: false,
    help: 'Jaise AW-123456789', placeholder: 'AW-...' },
  { key: 'GOOGLE_ADS_PURCHASE_SEND_TO', group: 'Google Ads', label: 'Google Ads Purchase Conversion (Send To)', type: 'text', secret: false,
    help: 'Jaise AW-123456789/AbCdEfGh', placeholder: 'AW-.../...' },

  // ---- Website ----
  { key: 'PUBLIC_BASE_URL', group: 'Website', label: 'Website ka asli Domain (Base URL)', type: 'url', secret: false,
    help: 'https ke saath pura domain, jaise https://winteraura.in — sitemap aur Meta reporting ke liye.', placeholder: 'https://your-domain.com' },

  // ---- Security / Cron ----
  { key: 'CRON_SECRET', group: 'Security / Cron', label: 'Cron Secret (Purchase Reporting)', type: 'secret', secret: true, canGenerate: true,
    help: 'Purchase reporting (/api/report-purchases) ki security ke liye. "Generate" dabakar naya bana lein — bas itna hi kaafi hai. Vercel Cron har minute apne aap chalta rahega, aapko Vercel me ye daalne ki zarurat nahi.', placeholder: '' },
];

export const SETTING_KEYS = SETTINGS_SPEC.map(s => s.key);
const SPEC_BY_KEY = Object.fromEntries(SETTINGS_SPEC.map(s => [s.key, s]));

export function validateSetting(key, rawValue) {
  const spec = SPEC_BY_KEY[key];
  if (!spec) throw new Error(`Unknown setting: ${key}`);
  const value = String(rawValue ?? '').trim();
  if (value.length > 2000) throw new Error(`${spec.label}: value bahut lamba hai`);
  if (spec.type === 'boolean') {
    if (!['true', 'false', ''].includes(value)) throw new Error(`${spec.label}: ON ya OFF chunein`);
    return value;
  }
  if (value === '') return '';
  if (key === 'PAYTM_UPI_ID' && !/^[-\w.]+@[\w.-]+$/.test(value)) throw new Error('UPI ID sahi format me likhein, jaise name@paytm');
  if (key === 'META_PIXEL_ID' && !/^\d{5,30}$/.test(value)) throw new Error('Meta Pixel ID sirf 5-30 digit ka number hota hai');
  if (key === 'META_GRAPH_API_VERSION' && !/^v\d+\.\d+$/.test(value)) throw new Error('API version aise likhein: v25.0');
  if (spec.type === 'url') {
    let parsed;
    try { parsed = new URL(value); } catch { throw new Error('Sahi URL likhein, jaise https://winteraura.in'); }
    if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) throw new Error('Production URL https:// se shuru hona chahiye');
    return parsed.origin;
  }
  return value;
}

// ---- storage (MongoDB) with a short in-memory cache ----
let cache = { at: 0, values: null };
const CACHE_MS = 15_000;

export async function loadPanelSettings({ fresh = false } = {}) {
  if (!fresh && cache.values && Date.now() - cache.at < CACHE_MS) return cache.values;
  let values = {};
  try {
    const db = await mongoDb();
    const doc = await db.collection('site_settings').findOne({ _id: 'config' });
    if (doc && typeof doc.values === 'object' && doc.values) values = doc.values;
  } catch {
    values = {}; // DB not configured yet -> env fallback still works
  }
  cache = { at: Date.now(), values };
  return values;
}

export function bustConfigCache() { cache = { at: 0, values: null }; }

/** Resolve one setting: Admin Panel value > env variable > '' */
export async function getSetting(key) {
  const panel = await loadPanelSettings();
  const fromPanel = typeof panel[key] === 'string' ? panel[key].trim() : '';
  if (fromPanel) return fromPanel;
  return String(process.env[key] || '').trim();
}

export async function getSettingsMap(keys = SETTING_KEYS) {
  const panel = await loadPanelSettings();
  const out = {};
  for (const key of keys) {
    const fromPanel = typeof panel[key] === 'string' ? panel[key].trim() : '';
    out[key] = fromPanel || String(process.env[key] || '').trim();
  }
  return out;
}

/** For the admin UI: value + where it is coming from. */
export async function describeSettings() {
  const panel = await loadPanelSettings();
  return SETTINGS_SPEC.map(spec => {
    const panelValue = typeof panel[spec.key] === 'string' ? panel[spec.key] : '';
    const envValue = String(process.env[spec.key] || '');
    const source = panelValue.trim() ? 'panel' : (envValue.trim() ? 'env' : 'none');
    return { ...spec, value: panelValue.trim() ? panelValue : envValue, panelValue, source, isSet: Boolean((panelValue || envValue).trim()) };
  });
}

export async function savePanelSettings(updates) {
  const clean = {};
  for (const [key, raw] of Object.entries(updates || {})) clean[key] = validateSetting(key, raw);
  const db = await mongoDb();
  const $set = {};
  const $unset = {};
  for (const [key, value] of Object.entries(clean)) {
    if (value === '') $unset[`values.${key}`] = '';
    else $set[`values.${key}`] = value;
  }
  const update = { $set: { ...$set, updatedAt: new Date() } };
  if (Object.keys($unset).length) update.$unset = $unset;
  await db.collection('site_settings').updateOne({ _id: 'config' }, update, { upsert: true });
  bustConfigCache();
  return clean;
}
