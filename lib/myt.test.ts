import { describe, expect, it } from 'vitest';
import { addCalendarDays, mytDate, mytDateTime, mytDayRange, mytWeekStart, parseMytLocalDateTime } from './myt';
import { computeExpiresOn, daysUntilExpiry } from '@/lib/stock/expiry';
import { getPreviousCompleteMonth } from '@/lib/payroll/period-ranges';
import { getCurrentWeek } from '@/lib/payroll/weekly-report';
import { defaultReportRange, reportTime } from '@/lib/reports/filters';

describe('Malaysia business clock', () => {
 it('formats a UTC sale and later confirmation as separate MYT instants', () => {
  expect(reportTime('2026-11-25T12:25:28.497462Z')).toBe('2026-11-25 20:25:28');
  expect(mytDateTime('2026-11-25T16:00:07Z')).toBe('2026-11-26 00:00:07');
  expect(mytDate('2026-11-25T23:59:59+08:00')).toBe('2026-11-25');
 });

 it('uses adjacent half-open days with no duplicate midnight transaction', () => {
  const next = mytDayRange('2026-12-01');
  expect(next).toEqual({ startIso: '2026-11-30T16:00:00.000Z', endIso: '2026-12-01T16:00:00.000Z' });
  expect(mytDayRange('2026-11-30')?.endIso).toBe(next?.startIso);
  expect(mytDate('2026-11-30T15:59:59.999Z')).toBe('2026-11-30');
  expect(mytDate('2026-11-30T16:00:00.000Z')).toBe('2026-12-01');
  expect(mytDayRange('2026-02-30')).toBeNull();
 });

 it('interprets a cross-midnight shift end once, as MYT rather than local browser time', () => {
  expect(parseMytLocalDateTime('2026-11-26T00:05')?.toISOString()).toBe('2026-11-25T16:05:00.000Z');
  expect(parseMytLocalDateTime('2026-11-26T00:05+08:00')).toBeNull();
  expect(parseMytLocalDateTime('2026-11-25T24:00')).toBeNull();
 });

 it('keeps Monday and month boundaries in MYT and date-only inputs unshifted', () => {
  const newWeek = new Date('2026-11-29T16:00:00Z');
  const newMonth = new Date('2026-11-30T16:00:00Z');
  expect(mytWeekStart(newWeek)).toBe('2026-11-30');
  expect(getCurrentWeek(newWeek).period_start).toBe('2026-11-30');
  expect(defaultReportRange(newMonth)).toEqual({ from: '2026-12-01', to: '2026-12-01' });
  expect(getPreviousCompleteMonth(newMonth)).toMatchObject({ period_start: '2026-11-01', period_end: '2026-11-30' });
  expect(addCalendarDays('2026-11-30', 1)).toBe('2026-12-01');
  expect(computeExpiresOn('2026-11-30')).toBe('2026-12-05');
  expect(daysUntilExpiry('2026-11-30', newMonth)).toBe(-1);
 });
});
