// The statistics report (/stats): pure, from visit rows and the per-minute online series. Times are campus time
// (America/Los_Angeles). A "person" is one visitor id; "people in an hour" are the visitors online at any moment of it.
import type { PresenceRow, SessionRow } from './store.ts';

export const STATS_TIME_ZONE = 'America/Los_Angeles';
const HOUR = 3_600_000;
/** A visit spread over more hours than this is cut there in the hourly tables (a tab left open for days). */
const MAX_HOURS_PER_VISIT = 24 * 7;
/** One lap of the running track at Drake Stadium. */
const TRACK_LAP_M = 400;

export interface ReportInput {
  sessions: readonly SessionRow[];
  presence: readonly PresenceRow[];
  /** Every visitor's first visit, across all time. */
  firstSeen: ReadonlyMap<string, number>;
  now: number;
  /** Start of the reported range (epoch ms; 0 = all time). */
  since: number;
  onlineNow: number;
  /** Display name of a building id (PlayerState.interior); the id is shown without one. */
  placeName?: (id: string) => string | undefined;
}

export interface HourRow { hour: string; people: number; peakOnline: number }
export interface DayRow { day: string; people: number; newPeople: number; visits: number; hoursPlayed: number; peakOnline: number }
export interface Ranked { key: string; count: number; name?: string }

export interface Report {
  generatedAt: string;
  timeZone: string;
  range: { from: string | null; to: string };
  onlineNow: number;
  peakOnline: { players: number; at: string | null };
  totals: {
    people: number; newPeople: number; returningPeople: number; visits: number;
    hoursPlayed: number; avgVisitMinutes: number; medianVisitMinutes: number;
    kmWalked: number; kmOnBear: number;
  };
  perHour: HourRow[];
  perDay: DayRow[];
  /** People per hour of the day (0 to 23), summed over the range: when campus is busiest. */
  byHourOfDay: number[];
  longestVisit: { name: string; minutes: number; day: string } | null;
  topBuildings: Ranked[];
  zones: Ranked[];
  emotes: Ranked[];
  activities: Ranked[];
  minigames: Ranked[];
  quests: Ranked[];
  devices: Ranked[];
  countries: Ranked[];
  names: Ranked[];
  /** Totals of the other counted actions (chat, sit, outfit, bus, teleport, rush:win). */
  actions: Ranked[];
  facts: string[];
}

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: STATS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});
const niceFmt = new Intl.DateTimeFormat('en-US', { timeZone: STATS_TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' });

/** Campus-time day ("2026-12-02") and hour (0 to 23) of an instant. */
export function campusTime(ms: number): { day: string; hour: number } {
  const p: Record<string, string> = {};
  for (const x of partsFmt.formatToParts(ms)) p[x.type] = x.value;
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}
const hourLabel = (ms: number): string => { const t = campusTime(ms); return `${t.day} ${String(t.hour).padStart(2, '0')}:00`; };
const nice = (ms: number): string => niceFmt.format(ms);
const clockHour = (h: number): string => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;

export function buildReport(input: ReportInput): Report {
  const { now, since } = input;
  const sessions = input.sessions.filter((s) => s.lastSeen >= since && s.started <= now);

  // ---- hourly / daily people (UTC hour buckets are campus hours too: the offset is whole hours)
  const hourPeople = new Map<number, Set<string>>();
  const dayPeople = new Map<string, Set<string>>();
  const dayVisits = new Map<string, number>();
  const dayMs = new Map<string, number>();
  const dayNew = new Map<string, Set<string>>();
  for (const s of sessions) {
    const from = Math.max(s.started, since), to = Math.max(from, s.lastSeen);
    const h0 = Math.floor(from / HOUR), h1 = Math.min(Math.floor(to / HOUR), h0 + MAX_HOURS_PER_VISIT);
    for (let h = h0; h <= h1; h++) {
      let set = hourPeople.get(h);
      if (!set) hourPeople.set(h, set = new Set());
      set.add(s.vid);
      const slice = Math.min(to, (h + 1) * HOUR) - Math.max(from, h * HOUR);
      const day = campusTime(h * HOUR).day;
      let ds = dayPeople.get(day);
      if (!ds) dayPeople.set(day, ds = new Set());
      ds.add(s.vid);
      dayMs.set(day, (dayMs.get(day) ?? 0) + Math.max(0, slice));
    }
    const startDay = campusTime(s.started).day;
    if (s.started >= since) dayVisits.set(startDay, (dayVisits.get(startDay) ?? 0) + 1);
    if (input.firstSeen.get(s.vid) === s.started && s.started >= since) {
      let n = dayNew.get(startDay);
      if (!n) dayNew.set(startDay, n = new Set());
      n.add(s.vid);
    }
  }

  // ---- players online at once
  const hourPeak = new Map<number, number>();
  const dayPeak = new Map<string, number>();
  let peak = { players: 0, minute: -1 };
  for (const p of input.presence) {
    const ms = p.minute * 60_000;
    if (ms < since) continue;
    const h = Math.floor(ms / HOUR);
    hourPeak.set(h, Math.max(hourPeak.get(h) ?? 0, p.players));
    const day = campusTime(ms).day;
    dayPeak.set(day, Math.max(dayPeak.get(day) ?? 0, p.players));
    if (p.players > peak.players) peak = { players: p.players, minute: p.minute };
  }

  const hours = [...new Set([...hourPeople.keys(), ...hourPeak.keys()])].sort((a, b) => a - b);
  const perHour: HourRow[] = hours.map((h) => ({ hour: hourLabel(h * HOUR), people: hourPeople.get(h)?.size ?? 0, peakOnline: hourPeak.get(h) ?? 0 }));
  const byHourOfDay = new Array<number>(24).fill(0);
  for (const h of hours) byHourOfDay[campusTime(h * HOUR).hour]! += hourPeople.get(h)?.size ?? 0;
  const days = [...new Set([...dayPeople.keys(), ...dayPeak.keys()])].sort();
  const perDay: DayRow[] = days.map((day) => ({
    day,
    people: dayPeople.get(day)?.size ?? 0,
    newPeople: dayNew.get(day)?.size ?? 0,
    visits: dayVisits.get(day) ?? 0,
    hoursPlayed: round1((dayMs.get(day) ?? 0) / HOUR),
    peakOnline: dayPeak.get(day) ?? 0,
  }));

  // ---- totals
  const people = new Set(sessions.map((s) => s.vid));
  const newPeople = new Set(sessions.filter((s) => (input.firstSeen.get(s.vid) ?? -1) >= since).map((s) => s.vid));
  const durations = sessions.map((s) => Math.max(0, s.lastSeen - s.started)).sort((a, b) => a - b);
  const totalMs = durations.reduce((a, b) => a + b, 0);
  const visitsBy = count(sessions.map((s) => s.vid));
  const walkM = sum(sessions.map((s) => s.walkM)), bearM = sum(sessions.map((s) => s.bearM));
  const longest = sessions.reduce<SessionRow | null>((a, s) => (!a || s.lastSeen - s.started > a.lastSeen - a.started ? s : a), null);

  // ---- what people did
  const events = new Map<string, number>();
  for (const s of sessions) for (const [k, n] of Object.entries(s.events)) events.set(k, (events.get(k) ?? 0) + n);
  const prefixed = (prefix: string): Ranked[] => rank(new Map([...events].filter(([k]) => k.startsWith(prefix)).map(([k, n]) => [k.slice(prefix.length), n])));
  const actions = rank(new Map([...events].filter(([k]) => !k.includes(':') || k === 'rush:win')));
  const topBuildings = rank(count(sessions.flatMap((s) => s.buildings))).slice(0, 15).map((b) => {
    const name = input.placeName?.(b.key);
    return name ? { ...b, name } : b;
  });
  const zones = rank(count(sessions.flatMap((s) => s.zones)));
  const devices = rank(count(sessions.map((s) => s.device)));
  // per person: a country seen on any visit, and the name of their latest visit
  const person = new Map<string, { country: string | null; name: string; at: number }>();
  for (const s of sessions) {
    const p = person.get(s.vid);
    if (!p) { person.set(s.vid, { country: s.country, name: s.name.trim(), at: s.started }); continue; }
    p.country ??= s.country;
    if (s.started > p.at) { p.name = s.name.trim(); p.at = s.started; }
  }
  const countries = rank(count([...person.values()].flatMap((p) => (p.country ? [p.country] : []))));
  const names = rank(count([...person.values()].map((p) => p.name).filter((n) => n && !/^player$/i.test(n)))).slice(0, 10);

  const report: Report = {
    generatedAt: new Date(now).toISOString(),
    timeZone: STATS_TIME_ZONE,
    range: { from: since > 0 ? new Date(since).toISOString() : null, to: new Date(now).toISOString() },
    onlineNow: input.onlineNow,
    peakOnline: { players: peak.players, at: peak.minute >= 0 ? new Date(peak.minute * 60_000).toISOString() : null },
    totals: {
      people: people.size,
      newPeople: newPeople.size,
      returningPeople: [...visitsBy.values()].filter((n) => n > 1).length,
      visits: sessions.length,
      hoursPlayed: round1(totalMs / HOUR),
      avgVisitMinutes: round1(durations.length ? totalMs / durations.length / 60_000 : 0),
      medianVisitMinutes: round1(durations.length ? durations[Math.floor(durations.length / 2)]! / 60_000 : 0),
      kmWalked: round1(walkM / 1000),
      kmOnBear: round1(bearM / 1000),
    },
    perHour,
    perDay,
    byHourOfDay,
    longestVisit: longest ? { name: longest.name, minutes: round1((longest.lastSeen - longest.started) / 60_000), day: campusTime(longest.started).day } : null,
    topBuildings,
    zones,
    emotes: prefixed('emote:'),
    activities: prefixed('played:'),
    minigames: prefixed('mini:'),
    quests: prefixed('quest:'),
    devices,
    countries,
    names,
    actions,
    facts: [],
  };
  report.facts = facts(report, sessions, events, peak.minute);
  return report;
}

function facts(r: Report, sessions: readonly SessionRow[], events: ReadonlyMap<string, number>, peakMinute: number): string[] {
  const out: string[] = [];
  const t = r.totals;
  if (t.people === 0) return ['Nobody has played in this range yet.'];
  out.push(`${t.people} different ${plural(t.people, 'person', 'people')} played, over ${t.visits} ${plural(t.visits, 'visit', 'visits')}.`);
  if (r.peakOnline.players > 0 && peakMinute >= 0) out.push(`The busiest moment had ${r.peakOnline.players} ${plural(r.peakOnline.players, 'player', 'players')} on campus at once (${nice(peakMinute * 60_000)}).`);
  const busiestDay = [...r.perDay].sort((a, b) => b.people - a.people)[0];
  if (busiestDay && r.perDay.length > 1) out.push(`The busiest day was ${busiestDay.day}, with ${busiestDay.people} people.`);
  const bestHour = r.byHourOfDay.indexOf(Math.max(...r.byHourOfDay));
  if (r.byHourOfDay[bestHour]! > 0) out.push(`The most popular hour to play is ${clockHour(bestHour)}.`);
  const night = sessions.filter((s) => campusTime(s.started).hour < 5).length;
  if (night > 0) out.push(`${night} ${plural(night, 'visit', 'visits')} started between midnight and 5 AM.`);
  const playedMin = Math.round(t.hoursPlayed * 60);
  out.push(`Together, players spent ${t.hoursPlayed >= 2 ? `${t.hoursPlayed} hours` : `${playedMin} ${plural(playedMin, 'minute', 'minutes')}`} on campus. The average visit lasted ${t.avgVisitMinutes} minutes.`);
  if (r.longestVisit && r.longestVisit.minutes >= 1) out.push(`The longest single visit was ${r.longestVisit.minutes} minutes, by ${r.longestVisit.name || 'a nameless Bruin'}.`);
  if (t.people > 1 && t.returningPeople > 0) out.push(`${pct(t.returningPeople, t.people)} of players came back for more than one visit.`);
  if (t.kmWalked > 0) out.push(`Players covered ${t.kmWalked} km getting around, about ${Math.round(t.kmWalked * 1000 / TRACK_LAP_M)} laps of Drake Stadium's track.`);
  if (t.kmOnBear > 0) out.push(`The Bruin Bear carried riders ${t.kmOnBear} km.`);
  const b = r.topBuildings[0];
  if (b) out.push(`The most visited building is ${b.name ?? b.key} (${b.count} ${plural(b.count, 'visit', 'visits')}).`);
  const z = r.zones.find((x) => x.key !== 'ucla');
  if (z) out.push(`${z.count} ${plural(z.count, 'visit', 'visits')} made it to ${z.key === 'rosebowl' ? 'the Rose Bowl' : z.key === 'jrs' ? 'Jackie Robinson Stadium' : z.key}.`);
  const e = r.emotes[0];
  if (e) out.push(`The favorite emote is "${e.key}", used ${e.count} ${plural(e.count, 'time', 'times')}.`);
  const chats = events.get('chat') ?? 0;
  if (chats > 0) out.push(`Players sent ${chats} quick-chat ${plural(chats, 'message', 'messages')}.`);
  const bus = events.get('bus') ?? 0;
  if (bus > 0) out.push(`Players took ${bus} bus ${plural(bus, 'ride', 'rides')}.`);
  const a = r.activities[0];
  if (a) out.push(`The most played group game is ${a.key} (${a.count} ${plural(a.count, 'player-round', 'player-rounds')}).`);
  const wins = events.get('rush:win') ?? 0;
  if (wins > 0) out.push(`${wins} Class Rush ${plural(wins, 'round was', 'rounds were')} won.`);
  const mobile = r.devices.find((d) => d.key === 'mobile')?.count ?? 0;
  if (mobile > 0) out.push(`${pct(mobile, t.visits)} of visits came from phones.`);
  if (r.countries.length > 1) out.push(`Players joined from ${r.countries.length} countries. Top: ${r.countries.slice(0, 3).map((c) => c.key).join(', ')}.`);
  const n = r.names[0];
  if (n && n.count > 1) out.push(`The most common player name is "${n.key}" (${n.count} people).`);
  return out;
}

function count(keys: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}
function rank(m: ReadonlyMap<string, number>): Ranked[] {
  return [...m].map(([key, n]) => ({ key, count: n })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const round1 = (x: number): number => Math.round(x * 10) / 10;
const pct = (a: number, b: number): string => `${Math.round((100 * a) / Math.max(1, b))}%`;
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** The report as plain text: facts first, then the hourly and daily tables. */
export function reportText(r: Report): string {
  const lines = [`UCLA Campus World stats (${r.timeZone}), ${r.range.from ? `since ${r.range.from}` : 'all time'}`, `Online now: ${r.onlineNow}`, ''];
  for (const f of r.facts) lines.push(`* ${f}`);
  lines.push('', 'Per day:', 'day          people  new  visits  hours  peak online');
  for (const d of r.perDay) lines.push(`${d.day}  ${pad(d.people, 6)}  ${pad(d.newPeople, 3)}  ${pad(d.visits, 6)}  ${pad(d.hoursPlayed, 5)}  ${pad(d.peakOnline, 11)}`);
  lines.push('', 'Per hour:', 'hour              people  peak online');
  for (const h of r.perHour) lines.push(`${h.hour}  ${pad(h.people, 6)}  ${pad(h.peakOnline, 11)}`);
  return `${lines.join('\n')}\n`;
}
const pad = (v: number, w: number): string => String(v).padStart(w);
