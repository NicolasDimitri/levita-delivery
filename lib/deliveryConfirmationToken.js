import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function getKey() {
  const secret = process.env.DELIVERY_CONFIRMATION_SECRET || '';
  if (!/^[0-9a-f]{64}$/i.test(secret)) {
    throw new Error('DELIVERY_CONFIRMATION_SECRET deve conter 64 caracteres hexadecimais');
  }
  return Buffer.from(secret, 'hex');
}

export function sealDeliveryToken(payload, purpose, ttlMs) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getKey(), iv);
  cipher.setAAD(Buffer.from(`delivery-confirmation:v1:${purpose}`));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify({ ...payload, expiresAt: Date.now() + ttlMs }), 'utf8'),
    cipher.final()
  ]);
  return ['v1', iv.toString('base64url'), ciphertext.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
}

export function openDeliveryToken(token, purpose, { allowExpired = false } = {}) {
  const key = getKey();
  if (typeof token !== 'string' || token.length > 4096) throw new Error('Credencial inválida');
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1' || !parts.slice(1).every(part => /^[A-Za-z0-9_-]+$/.test(part))) {
    throw new Error('Credencial inválida');
  }
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid token');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`delivery-confirmation:v1:${purpose}`));
    decipher.setAuthTag(tag);
    const payload = JSON.parse(Buffer.concat([
      decipher.update(Buffer.from(parts[2], 'base64url')),
      decipher.final()
    ]).toString('utf8'));
    if (!Number.isFinite(payload.expiresAt) || (!allowExpired && payload.expiresAt <= Date.now())) {
      throw new Error('Expired token');
    }
    return payload;
  } catch {
    throw new Error('Credencial inválida ou expirada');
  }
}

export function checkDeliveryTokenConfiguration() {
  getKey();
}
