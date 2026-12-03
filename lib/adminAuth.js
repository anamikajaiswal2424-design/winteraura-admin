/**
 * Admin login for /admin.
 *
 * Password is set from the panel itself on first visit and stored ONLY as a
 * scrypt hash in MongoDB (`site_settings` doc {_id:'admin_auth'}).
 * Optional override: if ADMIN_PASSWORD is set in Vercel env, that also works.
 * Login session = signed httpOnly cookie (7 days). Signing secret is derived
 * from the stored password hash, so changing the password logs out everyone.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mongoDb } from './mongo.js';

export const ADMIN_COOKIE = 'wa_admin';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPasswordHash(password, stored) {
  try {
    const [salt, hash] = String(stored || '').split(':');
    if (!salt || !hash) return false;
    const candidate = scryptSync(String(password), salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  } catch { return false; }
}

async function authDoc() {
  try {
    const db = await mongoDb();
    return await db.collection('site_settings').findOne({ _id: 'admin_auth' });
  } catch { return null; }
}

export async function adminPasswordState() {
  const envSet = Boolean(String(process.env.ADMIN_PASSWORD || '').trim());
  const doc = await authDoc();
  const dbSet = Boolean(doc?.passwordHash);
  return { passwordSet: envSet || dbSet, envSet, dbSet, mongoConfigured: Boolean(String(process.env.MONGODB_URI || '').trim()) };
}

export async function setupAdminPassword(password) {
  if (typeof password !== 'string' || password.length < 8) throw new Error('Password kam se kam 8 character ka rakhein');
  if (password.length > 200) throw new Error('Password bahut lamba hai');
  const state = await adminPasswordState();
  if (state.dbSet) throw new Error('Password pehle se set hai. Login karke andar se badlein.');
  const db = await mongoDb();
  await db.collection('site_settings').updateOne(
    { _id: 'admin_auth' },
    { $set: { passwordHash: hashPassword(password), updatedAt: new Date() } },
    { upsert: true }
  );
}

export async function changeAdminPassword(currentPassword, newPassword) {
  if (!(await verifyAdminPassword(currentPassword))) throw new Error('Purana (current) password galat hai');
  if (typeof newPassword !== 'string' || newPassword.length < 8) throw new Error('Naya password kam se kam 8 character ka rakhein');
  const db = await mongoDb();
  await db.collection('site_settings').updateOne(
    { _id: 'admin_auth' },
    { $set: { passwordHash: hashPassword(newPassword), updatedAt: new Date() } },
    { upsert: true }
  );
}

export async function verifyAdminPassword(password) {
  if (typeof password !== 'string' || !password) return false;
  const envPassword = String(process.env.ADMIN_PASSWORD || '');
  if (envPassword) {
    const a = Buffer.from(password), b = Buffer.from(envPassword);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  const doc = await authDoc();
  if (doc?.passwordHash) return verifyPasswordHash(password, doc.passwordHash);
  return false;
}

async function sessionSecret() {
  const doc = await authDoc();
  const material = [doc?.passwordHash || '', String(process.env.ADMIN_PASSWORD || ''), String(process.env.MONGODB_URI || '')].join('|');
  return createHmac('sha256', 'winteraura-admin').update(material).digest('hex');
}

export function signSession(expiresAtMs, secret) {
  const payload = Buffer.from(JSON.stringify({ exp: expiresAtMs })).toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token, secret, now = Date.now()) {
  try {
    const [payload, sig] = String(token || '').split('.');
    if (!payload || !sig) return false;
    const expected = createHmac('sha256', secret).update(payload).digest('base64url');
    const a = Buffer.from(sig), b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isFinite(exp) && exp > now;
  } catch { return false; }
}

export async function createSessionToken() {
  return signSession(Date.now() + SESSION_MS, await sessionSecret());
}

function cookieValue(req, name) {
  for (const part of String(req.headers?.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

export async function isAdminRequest(req) {
  const token = cookieValue(req, ADMIN_COOKIE);
  if (!token) return false;
  return verifySessionToken(token, await sessionSecret());
}

export function sessionCookieHeader(token) {
  const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_MS / 1000)}${secure ? '; Secure' : ''}`;
}

export function clearSessionCookieHeader() {
  const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}
