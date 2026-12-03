import { isAdminRequest } from '../../lib/adminAuth.js';
import { mongoDb } from '../../lib/mongo.js';
import { getSettingsMap } from '../../lib/siteConfig.js';

// IST today window: [today 12:00 AM IST, tomorrow 12:00 AM IST)
export function istTodayWindow(now = Date.now()) {
  const istNow = new Date(now + 5.5 * 60 * 60 * 1000);
  const start = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - 5.5 * 60 * 60 * 1000;
  return { start: new Date(start), end: new Date(start + 24 * 60 * 60 * 1000) };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await isAdminRequest(req))) return res.status(401).json({ success: false, error: 'Login required' });
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const { start, end } = istTodayWindow();
  const today = { createdAt: { $gte: start, $lt: end } };
  const out = {
    success: true,
    ordersToday: 0, paidToday: 0, pendingToday: 0, revenueToday: 0,
    metaSentToday: 0, metaPendingTotal: 0, metaFailedTotal: 0,
    transactionsToday: { total: 0, SUCCESS: 0, PENDING: 0, FAILED: 0 },
    paymentEnabled: false, metaConfigured: false,
  };

  try {
    const cfg = await getSettingsMap(['PAYMENT_ENABLED', 'META_PIXEL_ID', 'META_CAPI_ACCESS_TOKEN']);
    out.paymentEnabled = cfg.PAYMENT_ENABLED === 'true';
    out.metaConfigured = Boolean(cfg.META_PIXEL_ID?.trim() && cfg.META_CAPI_ACCESS_TOKEN?.trim());
  } catch { /* config status is best-effort */ }

  let db;
  try { db = await mongoDb(); } catch { return res.status(200).json(out); }

  try {
    const orders = db.collection('store_orders');
    out.ordersToday = await orders.countDocuments(today);
    out.paidToday = await orders.countDocuments({ ...today, status: 'paid' });
    out.pendingToday = await orders.countDocuments({ ...today, status: 'pending' });
    const rev = await orders.aggregate([
      { $match: { ...today, status: 'paid' } },
      { $group: { _id: null, total: { $sum: { $ifNull: ['$amount', 0] } } } },
    ]).toArray();
    out.revenueToday = rev[0]?.total || 0;
  } catch { /* collection missing -> zeros */ }

  try {
    const meta = db.collection('meta_purchase_orders');
    out.metaSentToday = await meta.countDocuments({ state: 'sent', sentAt: { $gte: start, $lt: end } });
    out.metaPendingTotal = await meta.countDocuments({ state: { $in: ['pending', 'processing'] } });
    out.metaFailedTotal = await meta.countDocuments({ state: 'failed' });
  } catch { /* zeros */ }

  try {
    const tx = db.collection('transactions');
    const grouped = await tx.aggregate([
      { $match: today },
      { $group: { _id: { $toUpper: { $ifNull: ['$status', 'UNKNOWN'] } }, count: { $sum: 1 } } },
    ]).toArray();
    for (const g of grouped) {
      out.transactionsToday.total += g.count;
      if (g._id === 'SUCCESS') out.transactionsToday.SUCCESS = g.count;
      else if (g._id === 'PENDING') out.transactionsToday.PENDING = g.count;
      else if (g._id === 'FAILED') out.transactionsToday.FAILED = g.count;
    }
  } catch { /* zeros */ }

  return res.status(200).json(out);
}
