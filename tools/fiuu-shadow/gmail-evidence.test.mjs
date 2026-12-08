import { describe, expect, it } from 'vitest';
import { parseGmailEvidence } from '../../supabase/functions/_shared/fiuu-gmail/gmail-evidence.mjs';

const order = `RKJ_${'A'.repeat(32)}`;
const authentication = 'mx.google.com; dkim=pass header.i=@fiuu.com header.s=selector header.b=ABCDabcd; '
  + 'dkim=pass header.i=@amazonses.com; spf=pass (google.com: approved sender) '
  + 'smtp.mailfrom=notice@mailer.fiuu.com; dmarc=pass (p=REJECT) header.from=fiuu.com';
const fields = [
  ['Transaction ID', '12345678'], ['Merchant Name', 'RKJ & Branch'], ['Order Number', order],
  ['Transaction Date/Time', '2026-12-08 22:45:05'], ['Service Items', 'Fiuu VT transaction.'],
  ['Payment Method', 'DuitNow QR Offline'],
];

function message() {
  const html = '<table><tr><td>MYR <span>10.00</span></td></tr>'
    + fields.map(([label, value]) => `<tr><td>${label}</td><td>${value.replace('&', '&amp;')}</td></tr>`).join('')
    + '</table>';
  return {
    id: 'abcdef1234567890', internalDate: `${Date.parse('2026-12-08T14:46:27Z')}`, labelIds: ['INBOX'],
    payload: {
      mimeType: 'text/html', body: { data: Buffer.from(html).toString('base64url') },
      headers: [
        { name: 'Received', value: 'by 2002:a05::1 with SMTP id example' },
        { name: 'Return-Path', value: '<notice@mailer.fiuu.com>' },
        { name: 'Received', value: 'from sender.example by mx.google.com with ESMTPS id example' },
        { name: 'Received-SPF', value: 'pass (google.com: approved sender)' },
        { name: 'Authentication-Results', value: authentication },
        { name: 'DKIM-Signature', value: 'v=1; a=rsa-sha256; d=fiuu.com; s=selector; h=From:Subject:Content-Type; b=ABCDabcdEFGH' },
        { name: 'From', value: 'Fiuu <notification@fiuu.com>' },
        { name: 'Subject', value: `Payment Success for RKJ & Branch [ ${order} ]` },
      ],
    },
  };
}

describe('Fiuu Gmail evidence', () => {
  it('reads the Fiuu HTML table, validates Google delivery, and preserves payment and receive times', () => {
    expect(parseGmailEvidence(message())).toMatchObject({
      orderId: order, transactionId: '12345678', merchant: 'RKJ & Branch', amount: '10.00', currency: 'MYR',
      paidAt: '2026-12-08T14:45:05.000Z', receivedAt: '2026-12-08T14:46:27.000Z',
      authentication: { dkim: 'pass', spf: 'pass', dmarc: 'pass' },
    });
  });

  it.each([
    ['lookalike domain', value => value.replace('header.i=@fiuu.com', 'header.i=@fiuu.com.example')],
    ['DKIM failure', value => value.replace('dkim=pass', 'dkim=fail')],
    ['SPF failure', value => value.replace('spf=pass', 'spf=fail')],
    ['unaligned envelope', value => value.replace('notice@mailer.fiuu.com', 'notice@other.example')],
    ['DMARC failure', value => value.replace('dmarc=pass', 'dmarc=fail')],
  ])('rejects %s', (_name, change) => {
    const input = message();
    input.payload.headers[4].value = change(authentication);
    expect(parseGmailEvidence(input)).toBeNull();
  });

  it('rejects a second Google verdict and a Gmail verdict outside the direct receipt headers', () => {
    const duplicate = message();
    duplicate.payload.headers.push(duplicate.payload.headers[4]);
    expect(parseGmailEvidence(duplicate)).toBeNull();
    const misplaced = message();
    misplaced.payload.headers.push(...misplaced.payload.headers.splice(4, 1));
    expect(parseGmailEvidence(misplaced)).toBeNull();
  });

  it('requires the passing Fiuu signature to cover the entire body and payment headers', () => {
    const partial = message();
    partial.payload.headers[5].value += '; l=0';
    expect(parseGmailEvidence(partial)).toBeNull();
    const unsignedType = message();
    unsignedType.payload.headers[5].value = unsignedType.payload.headers[5].value.replace(':Content-Type', '');
    expect(parseGmailEvidence(unsignedType)).toBeNull();
  });

  it('accepts the quoted DKIM signature prefix Gmail uses for base64 punctuation', () => {
    const input = message();
    input.payload.headers[4].value = authentication.replace('ABCDabcd', '"ABCD/ab+"');
    input.payload.headers[5].value = input.payload.headers[5].value.replace('ABCDabcd', 'ABCD/ab+');
    expect(parseGmailEvidence(input)?.transactionId).toBe('12345678');
  });

  it.each([
    ['ambiguous amount', html => html.replace('</table>', '<tr><td>MYR 1.00</td></tr></table>')],
    ['invalid date', html => html.replace('2026-12-08', '2026-11-31')],
    ['wrong payment method', html => html.replace('DuitNow QR Offline', 'DuitNow QR Online')],
    ['payment date after receipt', html => html.replace('22:45:05', '22:59:05')],
  ])('rejects %s from a valid delivery', (_name, change) => {
    const input = message();
    const html = Buffer.from(input.payload.body.data, 'base64url').toString('utf-8');
    input.payload.body.data = Buffer.from(change(html)).toString('base64url');
    expect(parseGmailEvidence(input)).toBeNull();
  });
});
