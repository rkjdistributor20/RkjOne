import { FIUU_SENDER, parseNotice } from './parser.mjs';

const MAX_BODY_LENGTH = 128_000;
const GMAIL_ID = /^[a-f0-9]{10,32}$/;

function onlyHeader(headers, name) {
  const matches = headers.filter(header => header.name.toLowerCase() === name);
  return matches.length === 1 ? matches[0].value.trim() : null;
}

function verifyGoogleDelivery(headers) {
  // Gmail prefixes the external MX hop, Received-SPF and its authentication verdict.
  // Require the direct-delivery layout and reject repeated Google verdicts.
  const resultIndexes = headers.flatMap(({ name, value }, index) =>
    name.toLowerCase() === 'authentication-results' && /^mx\.google\.com\s*;/i.test(value.trim()) ? [index] : []);
  if (resultIndexes.length !== 1) return false;
  const [index] = resultIndexes;
  const mxIndex = headers.findIndex(({ name, value }) => name.toLowerCase() === 'received'
    && /\bby mx\.google\.com with ESMTPS\b/i.test(value));
  if (mxIndex < 1 || index !== mxIndex + 2 || headers[mxIndex - 1].name.toLowerCase() !== 'return-path'
    || headers[mxIndex + 1].name.toLowerCase() !== 'received-spf'
    || !/^pass\s*\(google\.com:/i.test(headers[mxIndex + 1].value.trim())) return false;

  const envelope = headers[mxIndex - 1].value.trim().match(/^<([a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:mailer\.)?fiuu\.com)>$/i)?.[1];
  if (!envelope) return false;
  const verdicts = headers[index].value.replace(/\([^()]*\)/g, ' ').split(';').slice(1).map(part => part.trim());
  const results = verdicts.map(part => part.toLowerCase());
  const spf = results.filter(part => /^spf\s*=/.test(part));
  const dmarc = results.filter(part => /^dmarc\s*=/.test(part));
  const dkim = verdicts.filter(part => /^dkim\s*=/i.test(part) && /\bheader\.i=@fiuu\.com(?:\s|$)/i.test(part));
  return spf.length === 1 && /^spf=pass\s+/.test(spf[0])
    && spf[0].match(/\bsmtp\.mailfrom=([^\s]+)(?:\s|$)/)?.[1] === envelope.toLowerCase()
    && dmarc.length === 1 && /^dmarc=pass\s+/.test(dmarc[0])
    && /\bheader\.from=fiuu\.com(?:\s|$)/.test(dmarc[0])
    && dkim.length === 1 && /^dkim=pass\s+/i.test(dkim[0]) && coversNotice(headers, dkim[0]);
}

function coversNotice(headers, verdict) {
  const selector = verdict.match(/\bheader\.s=([\w-]+)(?:\s|$)/i)?.[1];
  const signaturePrefix = verdict.match(/\bheader\.b=(?:"([A-Za-z0-9+/]{8,})"|([A-Za-z0-9+/]{8,}))(?:\s|$)/i);
  const fingerprint = signaturePrefix?.[1] ?? signaturePrefix?.[2];
  if (!selector || !fingerprint) return false;
  const matching = headers.filter(header => header.name.toLowerCase() === 'dkim-signature')
    .map(header => header.value.split(';').map(tag => tag.trim().match(/^(\w+)\s*=\s*([\s\S]*)$/)))
    .filter(tags => tags.every((tag, index) => tag || index === tags.length - 1));
  const signatures = matching.flatMap(tags => {
    const pairs = tags.filter(Boolean).map(([, key, value]) => [key.toLowerCase(), value.replace(/\s+/g, '')]);
    const signature = new Map(pairs);
    return signature.size === pairs.length && signature.get('d')?.toLowerCase() === 'fiuu.com'
      && signature.get('s')?.toLowerCase() === selector.toLowerCase() && signature.get('b')?.startsWith(fingerprint)
      ? [signature] : [];
  });
  if (signatures.length !== 1) return false;
  const [signature] = signatures;
  const signedFields = signature.get('h')?.toLowerCase().split(':') ?? [];
  return !signature.has('l') && ['rsa-sha256', 'ed25519-sha256'].includes(signature.get('a')?.toLowerCase())
    && ['from', 'subject', 'content-type'].every(field => signedFields.includes(field));
}

const entities = { amp: '&', nbsp: ' ', quot: '"', apos: "'", lt: '<', gt: '>' };

function flattenTemplate(html) {
  // Interpret the known table layout as text. No rendering or external resources.
  return html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/<\/(?:td|tr|p)\s*>|<br\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
      if (code[0] !== '#') return Object.hasOwn(entities, code) ? entities[code] : entity;
      const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point >= 32 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point) : entity;
    });
}

function readBody(part) {
  const encoded = part.body?.data;
  if (typeof encoded !== 'string' || encoded.length > MAX_BODY_LENGTH * 2
    || !/^[A-Za-z0-9_-]+={0,2}$/.test(encoded)) return null;
  try {
    const bytes = Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
    return bytes.length <= MAX_BODY_LENGTH ? new TextDecoder('utf-8', { fatal: true }).decode(bytes) : null;
  } catch {
    return null;
  }
}

// Only accept the full API response fetched by our own server-side Gmail client.
export function parseGmailEvidence(message) {
  if (!GMAIL_ID.test(message?.id ?? '') || !Array.isArray(message.payload?.headers)
    || message.labelIds?.some(label => ['SPAM', 'TRASH', 'DRAFT', 'SENT'].includes(label))) return null;
  const { payload } = message;
  const subject = onlyHeader(payload.headers, 'subject');
  const from = onlyHeader(payload.headers, 'from');
  if (!subject || !from || !/^(?:notification@fiuu\.com|[^<>\r\n]{1,100}\s<notification@fiuu\.com>)$/i.test(from)
    || !verifyGoogleDelivery(payload.headers)) return null;
  const parts = payload.mimeType === 'multipart/alternative' ? payload.parts ?? [] : [payload];
  if (parts.length < 1 || parts.length > 2) return null;
  const mimeTypes = new Set();
  const notices = [];
  for (const part of parts) {
    if (part.filename || !['text/plain', 'text/html'].includes(part.mimeType) || mimeTypes.has(part.mimeType)) return null;
    mimeTypes.add(part.mimeType);
    const body = readBody(part);
    if (!body) return null;
    const notice = parseNotice({ subject, from: FIUU_SENDER, body: part.mimeType === 'text/html' ? flattenTemplate(body) : body });
    if (!notice) return null;
    notices.push(notice);
  }
  if (notices.length === 2 && JSON.stringify(notices[0]) !== JSON.stringify(notices[1])) return null;
  const { requiresTrustedHeaderVerification, ...notice } = notices[0];
  const receivedAt = Number(message.internalDate);
  if (!requiresTrustedHeaderVerification || !Number.isSafeInteger(receivedAt) || receivedAt <= 0
    || receivedAt > 8.64e15 || Date.parse(notice.paidAt) > receivedAt + 60_000) return null;
  return { ...notice, gmailMessageId: message.id, receivedAt: new Date(receivedAt).toISOString(),
    authentication: { receiver: 'mx.google.com', dkim: 'pass', spf: 'pass', dmarc: 'pass' } };
}
