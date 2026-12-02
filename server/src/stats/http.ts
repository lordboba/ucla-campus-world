// GET /stats: the play statistics report, open to anyone (counts and fun facts, nothing private). Shared by the Node
// server (server.ts) and the Cloudflare Durable Object (worker.ts).
//   /stats                  the facts and the per-day / per-hour tables as plain text, last 7 days
//   /stats?days=30          another range (1 to 3650 days), or days=all
//   /stats?format=json      the full report as JSON
import { reportText, type Report } from './report.ts';

export const STATS_PATH = '/stats';

export interface StatsHttpResponse { status: number; contentType: string; body: string }

export function statsResponse(url: URL, report: (days?: number) => Report): StatsHttpResponse {
  const daysParam = url.searchParams.get('days') ?? '7';
  let days: number | undefined;
  if (daysParam !== 'all') {
    days = Number(daysParam);
    if (!Number.isFinite(days) || days <= 0 || days > 3650) return { status: 400, contentType: 'text/plain; charset=utf-8', body: 'stats: days must be 1 to 3650, or all' };
  }
  const r = report(days);
  if (url.searchParams.get('format') === 'json') return { status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(r, null, 2) };
  return { status: 200, contentType: 'text/plain; charset=utf-8', body: reportText(r) };
}
