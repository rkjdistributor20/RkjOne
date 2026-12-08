// Pure shadow-mode matching. No network, database writes or payment fulfillment.
export function reconcileShadow(payments, notices) {
  const cents = v => {
    const s = String(v);
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const [a,b=''] = s.split('.');
    const n = Number(a)*100+Number(b.padEnd(2,'0'));
    return Number.isSafeInteger(n) && n>0 ? n : null;
  };
  return payments.map(p => {
    const candidates = notices.filter(n => n.orderId === p.orderId);
    const result = (status) => ({orderId:p.orderId,status});
    if (p.status !== 'QUARANTINED') return result('SKIP');
    if (!/^RKJ_[A-F0-9]{32}$/.test(p.orderId) || cents(p.amount)===null) return result('INVALID');
    if (!candidates.length) return result('NO_EMAIL');
    if (candidates.length!==1 || payments.filter(x=>x.orderId===p.orderId).length!==1) return result('CONFLICT');
    const n=candidates[0];
    if (n.currency!=='MYR' || n.status!=='SUCCESS' || !/^\d+$/.test(n.transactionId) || cents(n.amount)!==cents(p.amount)) return result('CONFLICT');
    if (p.transactionId && p.transactionId!==n.transactionId) return result('CONFLICT');
    if (notices.some(x=>x.orderId!==p.orderId && x.transactionId===n.transactionId) || payments.some(x=>x.orderId!==p.orderId && x.transactionId===n.transactionId)) return result('CONFLICT');
    return {...result('AWAIT_PROVIDER_VERIFICATION'),transactionId:n.transactionId};
  });
}
