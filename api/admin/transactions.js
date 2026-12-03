import { isAdminRequest } from '../../lib/adminAuth.js';
import { mongoDb } from '../../lib/mongo.js';
import { istTodayWindow } from './dashboard.js';

const PAGE_SIZE = 100;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await isAdminRequest(req))) return res.status(401).json({ success: false, error: 'Login required' });
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });
  try {
    const range = req.query?.range === 'all' ? 'all' : 'today';
    const status = String(req.query?.status || '').trim().toUpperCase();
    const page = Math.max(1, parseInt(req.query?.page || '1', 10) || 1);
    const base = {};
    if (range === 'today') {
      const { start, end } = istTodayWindow();
      base.createdAt = { $gte: start, $lt: end };
    }
    const col = (await mongoDb()).collection('transactions');

    const grouped = await col.aggregate([
      { $match: base },
      { $group: { _id: { $toUpper: { $ifNull: ['$status', 'UNKNOWN'] } }, count: { $sum: 1 } } },
    ]).toArray();
    const summary = { total: 0 };
    for (const g of grouped) { summary[g._id] = g.count; summary.total += g.count; }

    const filter = { ...base };
    if (['SUCCESS', 'PENDING', 'FAILED'].includes(status)) filter.status = { $regex: new RegExp('^' + status + '$', 'i') };
    const total = await col.countDocuments(filter);
    const transactions = await col.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .toArray();
    return res.status(200).json({ success: true, transactions, summary, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
  } catch (e) {
    return res.status(503).json({ success: false, error: 'Transactions could not be loaded' });
  }
}
