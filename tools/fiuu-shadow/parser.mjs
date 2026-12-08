// Parse trusted Gmail-delivered text; never use a caller-supplied auth flag for posting.
export function parseNotice({subject,body,from}) {
  if (from.trim().toLowerCase() !== 'notification@fiuu.com') return null;
  const s=subject.match(/^Payment Success for (.+) \[ (RKJ_[A-F0-9]{32}) \]$/);
  const field=(name)=>{const lines=body.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);const hits=lines.flatMap((x,i)=>x===name?[lines[i+1]]:[]);return hits.length===1?hits[0]:null;};
  const amount=body.match(/^\s*MYR (\d+\.\d{2})\s*(?:\r?\n|$)/);
  const tid=field('Transaction ID'), merchant=field('Merchant Name'), orderId=field('Order Number'), date=field('Transaction Date/Time');
  if(!s||!amount||!tid||!/^\d+$/.test(tid)||orderId!==s[2]||merchant!==s[1]||!date||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(date)||field('Service Items')!=='Fiuu VT transaction.'||field('Payment Method')!=='DuitNow QR Offline') return null;
  return {orderId,transactionId:tid,merchant,amount:amount[1],currency:'MYR',status:'SUCCESS',date,requiresTrustedHeaderVerification:true};
}
