import { clearSessionCookieHeader } from '../../lib/adminAuth.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  res.setHeader('Set-Cookie', clearSessionCookieHeader());
  return res.status(200).json({ success: true });
}
