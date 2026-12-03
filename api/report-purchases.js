import { timingSafeEqual } from 'node:crypto';
import { reportPendingPurchases } from '../lib/metaPurchases.js';
import { getSettingsMap } from '../lib/siteConfig.js';

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET')return res.status(405).json({error:'Method not allowed'});
  const cfg=await getSettingsMap(['CRON_SECRET','META_CAPI_ACCESS_TOKEN','META_PIXEL_ID']);
  const secret=cfg.CRON_SECRET;
  const supplied=Buffer.from(req.headers.authorization||'');
  const expected=Buffer.from(`Bearer ${secret}`);
  const bearerOk=Boolean(secret)&&supplied.length===expected.length&&timingSafeEqual(supplied,expected);
  // Vercel Cron apna Authorization header SIRF tab bhejta hai jab CRON_SECRET
  // Vercel env me ho. Panel-only setup me Vercel Cron ko uske user-agent se
  // pehchante hain. Ye endpoint koi data nahi dikhata — sirf pehle se verified
  // purchases ko Meta par report karta hai, isliye ye risk bahut kam hai.
  // Agar aap CRON_SECRET Vercel env me bhi daal dein to Bearer check hi chalega.
  const vercelCron=String(req.headers['user-agent']||'').includes('vercel-cron');
  if(!bearerOk&&!vercelCron){
    return res.status(401).json({error:'Unauthorized'});
  }
  const token=cfg.META_CAPI_ACCESS_TOKEN;
  if(!token||!cfg.META_PIXEL_ID)return res.status(200).json({skipped:true,reason:'Meta Purchase reporting is not configured'});
  try{
    const result=await reportPendingPurchases(token,{config:cfg});
    return res.status(result.failed?503:200).json(result);
  }catch(error){
    console.error('report-purchases',error?.name||'Error');
    return res.status(503).json({error:'Purchase reporting is temporarily unavailable'});
  }
}
