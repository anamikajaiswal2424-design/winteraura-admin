import { getSettingsMap } from '../lib/siteConfig.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'public,s-maxage=60');
  const cfg = await getSettingsMap(['GOOGLE_TAG_ID', 'GOOGLE_ADS_PURCHASE_SEND_TO', 'META_PIXEL_ID']);
  return res.status(200).json({
    googleTagId: cfg.GOOGLE_TAG_ID || '',
    googleAdsPurchaseSendTo: cfg.GOOGLE_ADS_PURCHASE_SEND_TO || '',
    metaPixelId: cfg.META_PIXEL_ID || ''
  });
}
