import { mytDate } from '@/lib/myt';

/** Tempoh payroll bulanan - bulan lepas (lengkap) */

export type PeriodRange = {
 period_start: string;
 period_end: string;
 label: string;
};

function toIsoDate(d: Date) {
 return d.toISOString().slice(0, 10);
}

export function getPreviousCompleteMonth(reference = new Date()): PeriodRange {
 const [year, month] = mytDate(reference).split('-').map(Number);
 const start = new Date(Date.UTC(year, month - 2, 1));
 const end = new Date(Date.UTC(year, month - 1, 0));
 const monthNames = [
 'Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun',
 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis',
 ];
 const label = `${monthNames[start.getUTCMonth()]} ${start.getUTCFullYear()}`;
 return {
 period_start: toIsoDate(start),
 period_end: toIsoDate(end),
 label,
 };
}

export function periodDays(start: string, end: string) {
 const s = new Date(start);
 const e = new Date(end);
 return Math.round((e.getTime() ?? s.getTime()) / 86400000) + 1;
}
