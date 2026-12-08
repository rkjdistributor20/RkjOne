export const FIUU_SENDER = 'notification@fiuu.com';
export const FIUU_PAYMENT_METHOD = 'DuitNow QR Offline';

// This only interprets the notice. The caller must independently verify Gmail's headers.
export function parseNotice({ subject, body, from }) {
  if (from.trim().toLowerCase() !== FIUU_SENDER) return null;
  const subjectMatch = subject.match(/^Payment Success for (.{1,180}) \[ (RKJ_[A-F0-9]{32}) \]$/);
  const lines = body.split(/\r?\n/).map(line => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const field = name => {
    const matches = lines.flatMap((line, index) => line === name ? [lines[index + 1]] : []);
    return matches.length === 1 ? matches[0] : null;
  };
  const amounts = lines.filter(line => /^MYR\b/.test(line));
  const amount = amounts.length === 1 ? amounts[0].match(/^MYR ([0-9]{1,10}\.[0-9]{2})$/)?.[1] : null;
  const transactionId = field('Transaction ID');
  const merchant = field('Merchant Name');
  const orderId = field('Order Number');
  const date = field('Transaction Date/Time');
  const method = field('Payment Method');
  if (!subjectMatch || !amount || Number(amount) <= 0 || !/^[0-9]{6,30}$/.test(transactionId ?? '')
    || orderId !== subjectMatch[2] || merchant !== subjectMatch[1]
    || field('Service Items') !== 'Fiuu VT transaction.' || method !== FIUU_PAYMENT_METHOD
    || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(date ?? '')) return null;
  const time = new Date(`${date.replace(' ', 'T')}+08:00`);
  if (!Number.isFinite(time.getTime())
    || new Date(time.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ') !== date) return null;
  return { orderId, transactionId, merchant, amount, currency: 'MYR', status: 'SUCCESS', date,
    paidAt: time.toISOString(), method, requiresTrustedHeaderVerification: true };
}
