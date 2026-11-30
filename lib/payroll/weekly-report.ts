import { addCalendarDays, mytWeekStart } from '@/lib/myt';

/** ISO week: Monday start (Malaysia payroll convention) */

export type WeekRange = {
 period_start: string;
 period_end: string;
 label: string;
};

export function getWeekRangeContaining(reference: Date, offsetWeeks = 0): WeekRange {
 const start = addCalendarDays(mytWeekStart(reference), offsetWeeks * 7);
 const end = addCalendarDays(start, 6);
 return {
 period_start: start,
 period_end: end,
 label: `${start} - ${end}`,
 };
}

/** Minggu lepas (lengkap) - lalai untuk jana gaji pekerja asing */
export function getPreviousCompleteWeek(reference = new Date()): WeekRange {
 return getWeekRangeContaining(reference, -1);
}

export function getCurrentWeek(reference = new Date()): WeekRange {
 return getWeekRangeContaining(reference, 0);
}
