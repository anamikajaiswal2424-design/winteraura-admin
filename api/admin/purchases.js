import { isAdminRequest } from '../../lib/adminAuth.js';
import { mongoDb } from '../../lib/mongo.js';
import { getSettingsMap } from '../../lib/siteConfig.js';
import { reportPendingPurchases } from '../../lib/metaPurchases.js';

const PAGE_SIZE = 50;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await isAdminRequest(req))) return res.status(401).json({ success: false, error: 'Login required' });
  try {
    const db = await mongoDb();
    const col = db.collection('meta_purchase_orders');

    if (req.method === 'GET') {
      const state = String(req.query?.state || '').trim().toLowerCase();
      const page = Math.max(1, parseInt(req.query?.page || '1', 10) || 1);
      const filter = {};
      if (['sent', 'pending', 'failed', 'processing'].includes(state)) filter.state = state;
      const total = await col.countDocuments(filter);
      const purchases = await col.find(filter, { projection: { userData: 0 } })
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .toArray();
      return res.status(200).json({ success: true, purchases, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
    }

    if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

    const cfg = await getSettingsMap(['META_CAPI_ACCESS_TOKEN', 'META_PIXEL_ID', 'META_GRAPH_API_VERSION', 'PUBLIC_BASE_URL']);
    const token = cfg.META_CAPI_ACCESS_TOKEN?.trim();
    if (!token) return res.status(400).json({ success: false, error: 'Meta CAPI Access Token is not set. Add it in the Settings tab first.' });

    if (req.body?.action === 'retry_all') {
      const summary = await reportPendingPurchases(token, { config: cfg });
      return res.status(200).json({ success: true, summary });
    }
    if (req.body?.action === 'retry_one') {
      const id = String(req.body?.id || '').trim();
      if (!id) return res.status(400).json({ success: false, error: 'Purchase id is required' });
      await col.updateOne(
        { _id: id, state: 'failed' },
        { $set: { state: 'pending', nextCheckAt: new Date() } }
      );
      await col.updateOne(
        { _id: id, state: { $in: ['pending', 'processing'] } },
        { $set: { nextCheckAt: new Date() } }
      );
      const summary = await reportPendingPurchases(token, { config: cfg, maxOrders: 10 });
      return res.status(200).json({ success: true, summary });
    }
    return res.status(400).json({ success: false, error: 'Unknown action' });
  } catch (e) {
    console.error('admin/purchases', e?.name || 'Error');
    return res.status(503).json({ success: false, error: 'Meta Purchases could not be loaded' });
  }
}
