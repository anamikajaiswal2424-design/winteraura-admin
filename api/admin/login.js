import { adminPasswordState, setupAdminPassword, verifyAdminPassword, isAdminRequest, createSessionToken, sessionCookieHeader } from '../../lib/adminAuth.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const state = await adminPasswordState();
      return res.status(200).json({ authenticated: await isAdminRequest(req), ...state });
    }
    if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

    const state = await adminPasswordState();
    if (!state.mongoConfigured) {
      return res.status(503).json({ success: false, code: 'MONGODB_NOT_CONFIGURED', error: 'Pehle Vercel me sirf ek baar MONGODB_URI add karein (Settings > Environment Variables). Admin panel ki saari settings usi database me save hoti hain. Uske baad koi env variable nahi chahiye.' });
    }
    // First visit: create the admin password
    if (req.body?.action === 'setup') {
      if (state.passwordSet) return res.status(409).json({ success: false, error: 'Password pehle se set hai, login karein.' });
      await setupAdminPassword(req.body?.password);
    } else {
      if (!state.passwordSet) return res.status(409).json({ success: false, code: 'SETUP_REQUIRED', error: 'Pehle admin password banayein.' });
      if (!(await verifyAdminPassword(req.body?.password))) return res.status(401).json({ success: false, error: 'Password galat hai' });
    }
    res.setHeader('Set-Cookie', sessionCookieHeader(await createSessionToken()));
    return res.status(200).json({ success: true });
  } catch (e) {
    return res.status(400).json({ success: false, error: e.message || 'Login fail ho gaya' });
  }
}
