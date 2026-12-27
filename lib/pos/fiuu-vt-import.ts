export type FiuuVtImportRow = {
 order: string;
 branch: string;
 reference: string;
 cents: number;
 status: string;
 providerAt: string;
 reportDate: string | null;
};

export const FIUU_VT_IMPORT_BYTES = 512 * 1024;
export const FIUU_VT_IMPORT_LIMIT = 750;

function csvRows(text: string) {
 const rows: string[][] = [];
 let row: string[] = [];
 let field = '';
 let state: 'plain' | 'quoted' | 'closed' = 'plain';
 for (const char of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n') {
  if (state === 'quoted') {
   if (char === '"') state = 'closed';
   else field += char;
  } else if (state === 'closed' && char === '"') {
   field += '"';
   state = 'quoted';
  } else if (char === ',' || char === '\n') {
   row.push(field.trim());
   state = 'plain';
   field = '';
   if (char === '\n') {
    if (row.some(Boolean)) rows.push(row);
    row = [];
   }
  } else if (state === 'closed' || (char === '"' && field)) {
   throw new Error('Format petikan CSV tidak sah.');
  } else if (char === '"') {
   state = 'quoted';
  } else {
   field += char;
  }
 }
 if (state === 'quoted') throw new Error('Baris CSV tidak lengkap.');
 return rows;
}

function mytTimestamp(date: string, time: string) {
 if (!/^\d{8}$/.test(date) || !/^\d{6}$/.test(time)) return null;
 const local = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}`;
 const epoch = Date.parse(`${local}+08:00`);
 if (!Number.isFinite(epoch) || new Date(epoch + 28_800_000).toISOString().slice(0, 19) !== local) return null;
 return new Date(epoch).toISOString();
}

export const FIUU_VT_STATUS_CSV_HEADER = 'order_id,merchant_id,provider_reference,amount_sen,currency,status,transaction_myt';

export function parseFiuuVtImport(text: string) {
 const [header = [], ...rows] = csvRows(text);
 const settlement = header[0] === 'H' && header[1] === 'MYR';
 const standard = header.map((part) => part.toLowerCase()).join(',') === FIUU_VT_STATUS_CSV_HEADER;
 if (!settlement && !standard) throw new Error('Gunakan CSV settlement Fiuu atau templat status transaksi.');
 const details = settlement ? rows.filter((row) => row[0] === 'D') : rows;
 if (settlement && (!/^masterkayajunus(?:0[1-9]|[12][0-9]|3[0-6])$/.test(header[5] ?? '')
  || !mytTimestamp(header[6] ?? '', '000000') || !/^\d+$/.test(header[4] ?? '') || Number(header[4]) !== details.length)) {
  throw new Error('Pengepala pedagang atau jumlah baris settlement tidak sepadan.');
 }
 if (!details.length || details.length > FIUU_VT_IMPORT_LIMIT) throw new Error('Fail mesti mengandungi 1 hingga 750 baris transaksi.');

 const unique = new Map<string, FiuuVtImportRow>();
 let skipped = 0;
 for (const row of details) {
  const order = settlement ? row[2] : row[0];
  const merchant = row[1];
  const reference = settlement ? row[4] : row[2];
  const amount = settlement ? row[12] : row[3];
  const currency = settlement ? row[13] : row[4];
  const status = (settlement ? row[19] : row[5])?.toUpperCase();
  const time = settlement ? null : row[6]?.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  const providerAt = settlement ? mytTimestamp(row[10] ?? '', (row[11] ?? '').padStart(6, '0'))
   : time ? mytTimestamp(time.slice(1, 4).join(''), time.slice(4).join('')) : null;
  const branch = /^masterkayajunus(0[1-9]|[12][0-9]|3[0-6])$/.exec(merchant ?? '')?.[1];
  if (settlement && merchant !== header[5]) throw new Error('Pedagang pada baris detail tidak sepadan dengan pengepala.');
  if (settlement && (!order?.startsWith('RKJ_') || status !== 'SETTLED')) { skipped++; continue; }
  if (!order || !/^RKJ_[0-9A-F]{32}$/.test(order) || !branch || !/^\d{6,30}$/.test(reference ?? '')
   || !/^[0-9]{1,9}$/.test(amount ?? '') || Number(amount) <= 0 || currency !== 'MYR' || !providerAt
   || !['SETTLED', 'CAPTURED', 'FAILED', 'REFUNDED', 'VOIDED', 'PENDING'].includes(status ?? '')) {
   throw new Error('Baris transaksi mempunyai pesanan, status, amaun atau masa MYT yang tidak sah.');
  }
  const evidence = { order, branch: `BR0${branch}`, reference, cents: Number(amount), status, providerAt,
   reportDate: settlement ? header[6] : null };
  const previous = unique.get(order);
  if (previous && JSON.stringify(previous) !== JSON.stringify(evidence)) throw new Error('Bukti bercanggah untuk pesanan yang sama dalam fail.');
  unique.set(order, evidence);
 }
 return { rows: [...unique.values()], source: settlement ? 'FIUU_SETTLEMENT_UPLOAD' : 'FIUU_STATUS_UPLOAD', skipped };
}
