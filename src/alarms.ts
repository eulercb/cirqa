export const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export type Alarm = { id: string; label: string; time: string; days: number[]; enabled: boolean };
export const storageKey = 'cirqa.alarms.v1';
export function isAlarm(value: unknown): value is Alarm {
  if (!value || typeof value !== 'object') return false;
  const a = value as Alarm;
  return typeof a.id === 'string' && a.id.length > 0 && typeof a.label === 'string' && a.label.length <= 40 && typeof a.enabled === 'boolean' && /^([01]\d|2[0-3]):[0-5]\d$/.test(a.time) && Array.isArray(a.days) && a.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(a.days).size === a.days.length;
}
export function repeatLabel(selected: number[]) {
  if (!selected.length) return 'Once · next occurrence';
  if (selected.length === 7) return 'Every day';
  if (selected.join() === '0,1,2,3,4') return 'Weekdays';
  if (selected.join() === '5,6') return 'Weekends';
  return selected.map(d => days[d]).join(', ');
}
export function nextOccurrence(alarm: Alarm, now = new Date()): Date | null {
  if (!alarm.enabled) return null;
  const [h, m] = alarm.time.split(':').map(Number);
  for (let offset = 0; offset <= 7; offset++) {
    const next = new Date(now); next.setDate(next.getDate() + offset); next.setHours(h, m, 0, 0);
    if (next > now && (!alarm.days.length || alarm.days.includes((next.getDay() + 6) % 7))) return next;
  }
  return null;
}
