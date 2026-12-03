import { isAdminRequest } from '../../lib/adminAuth.js';
import { mongoDb } from '../../lib/mongo.js';

const PAGE_SIZE = 50;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await isAdminRequest(req))) return res.status(401).json({ success: false, error: 'Login required' });
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });
  try {
    const status = String(req.query?.status || '').trim().toLowerCase();
    const q = String(req.query?.q || '').trim();
    const page = Math.max(1, parseInt(req.query?.page || '1', 10) || 1);
    const filter = {};
    if (['paid', 'pending'].includes(status)) filter.status = status;
    if (q) {
      filter.$or = [{ txnid: q }, { 'address.phone': { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } }];
    }
    const col = (await mongoDb()).collection('store_orders');
    const total = await col.countDocuments(filter);
    const orders = await col.find(filter, { projection: { tokenHash: 0 } })
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .toArray();
    return res.status(200).json({ success: true, orders, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
  } catch (e) {
    return res.status(503).json({ success: false, error: 'Orders could not be loaded' });
  }
}
