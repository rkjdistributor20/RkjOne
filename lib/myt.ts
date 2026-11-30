export const MYT_ZONE = 'Asia/Kuala_Lumpur';
const DAY_MS = 86_400_000;

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
 timeZone: MYT_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
 hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Local business date/time from an absolute instant, independent of host TZ. */
export function mytDateTime(value: string | Date = new Date()): string {
 const parts = Object.fromEntries(partsFormatter.formatToParts(new Date(value)).map((part) => [part.type, part.value]));
 return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function mytDate(value: string | Date = new Date()): string {
 return mytDateTime(value).slice(0, 10);
}

/** Calendar dates are labels, not local-midnight instants. */
export function addCalendarDays(day: string, days: number): string {
 return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Same calendar overflow as Date.setMonth, without using the host clock. */
export function addCalendarMonths(day: string, months: number): string {
 const calendar = new Date(`${day}T00:00:00Z`);
 calendar.setUTCMonth(calendar.getUTCMonth() + months);
 return calendar.toISOString().slice(0, 10);
}

export function mytWeekStart(now = new Date()): string {
 const day = mytDate(now);
 return addCalendarDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** Parse a current MYT wall-clock input once; reject rollover dates/times. */
export function parseMytLocalDateTime(value: string): Date | null {
 if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return null;
 const result = new Date(`${value}+08:00`);
 if (!Number.isFinite(result.getTime())) return null;
 return mytDateTime(result).replace(' ', 'T').slice(0, value.length) === value ? result : null;
}

export function mytDayRange(day = mytDate()) {
 const start = parseMytLocalDateTime(`${day}T00:00`);
 if (!start) return null;
 return { startIso: start.toISOString(), endIso: new Date(start.getTime() + DAY_MS).toISOString() };
}
