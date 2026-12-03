import { randomBytes } from 'node:crypto';
import { isAdminRequest, changeAdminPassword } from '../../lib/adminAuth.js';
import { describeSettings, savePanelSettings } from '../../lib/siteConfig.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await isAdminRequest(req))) return res.status(401).json({ success: false, error: 'Login required' });
  try {
    if (req.method === 'GET') {
      return res.status(200).json({
        success: true,
        mongoConfigured: Boolean(String(process.env.MONGODB_URI || '').trim()),
        settings: await describeSettings(),
      });
    }
    if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

    if (req.body?.action === 'change_password') {
      await changeAdminPassword(req.body.currentPassword, req.body.newPassword);
      return res.status(200).json({ success: true, message: 'Password badal gaya. Dobara login karein.' });
    }
    if (req.body?.action === 'generate_cron_secret') {
      const secret = randomBytes(24).toString('hex');
      await savePanelSettings({ CRON_SECRET: secret });
      return res.status(200).json({ success: true, cronSecret: secret });
    }
    if (req.body?.settings && typeof req.body.settings === 'object') {
      const saved = await savePanelSettings(req.body.settings);
      return res.status(200).json({ success: true, saved, settings: await describeSettings(), message: 'Settings save ho gayi. Website par turant live hain, redeploy ki zarurat nahi.' });
    }
    return res.status(400).json({ success: false, error: 'Kuch bheja hi nahi gaya' });
  } catch (e) {
    return res.status(400).json({ success: false, error: e.message || 'Save fail ho gaya' });
  }
}
