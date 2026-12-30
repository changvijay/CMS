import type { Platform } from '../../services/agency';

export const PLATFORM_LABEL: Record<Platform, string> = { instagram: 'Instagram', facebook: 'Facebook Page' };

export function formatDay(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const formatCount = (n: number | null | undefined) => (n === null || n === undefined ? '–' : n.toLocaleString());

/** 10000 -> 10K, 1000000 -> 1M */
export const formatShort = (n: number) => (n >= 1000000 ? `${n / 1000000}M` : n >= 1000 ? `${n / 1000}K` : String(n));

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
export const daysAgo = (iso: string) => Math.round((startOfDay(new Date()) - startOfDay(new Date(iso))) / 86400000);

/** "Today", "Yesterday", "5 days ago", then the date. */
export function formatAgo(iso: string | null): string {
  if (!iso) return '–';
  const days = daysAgo(iso);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days <= 30 ? `${days} days ago` : formatDay(iso) ?? '–';
}

/** "today, 9:04 AM" */
export function formatWhen(iso: string): string {
  const days = daysAgo(iso);
  const day = days <= 0 ? 'today' : days === 1 ? 'yesterday' : formatDay(iso);
  return `${day}, ${new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}
