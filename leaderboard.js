// Time-trial leaderboards: top 5 per track this week (from Monday 00:00 UTC) and of all time.
// With SUPABASE_URL and SUPABASE_KEY set in config.js, times are shared online with everyone.
// Without them, the boards are saved on this device only.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const TOP_N = 5;
export const isOnline = Boolean(SUPABASE_URL && SUPABASE_KEY);

// Start of this week, Monday 00:00 UTC (the same week the database uses).
export function weekStart(now = new Date()) {
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceMonday));
}

const localKey = (track) => `pr_times_${track}`;
const readLocal = (track) => {
  try { return JSON.parse(localStorage.getItem(localKey(track))) || []; } catch (e) { return []; }
};
// One entry per racer: names are compared ignoring case and spaces at the ends.
export const nameKey = (name) => String(name || '').trim().toLowerCase();
export function bestPerName(list) {
  const seen = new Set();
  return [...list].sort((a, b) => a.time - b.time).filter((e) => {
    const k = nameKey(e.name);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
const fastest = (list) => bestPerName(list).slice(0, TOP_N);
const thisWeek = (list) => list.filter((e) => e.date && new Date(e.date) >= weekStart());

const base = () => SUPABASE_URL.replace(/\/$/, '');

// period: 'week' or 'all' -> [{ name, time, body }] fastest first (body: the car the time was set in).
// Reads go straight to the database (browsers may only read track, name, time, body).
export async function topTimes(track, period = 'all') {
  if (!isOnline) return fastest(period === 'week' ? thisWeek(readLocal(track)) : readLocal(track));
  const table = period === 'week' ? 'times_week' : 'times';
  // read extra rows so the board still has 5 different racers after repeats are dropped
  const res = await fetch(`${base()}/rest/v1/${table}?track=eq.${encodeURIComponent(track)}&select=name,time,body&order=time.asc&limit=100`, {
    headers: { apikey: SUPABASE_KEY },
  });
  if (!res.ok) throw new Error(`Leaderboard error ${res.status}`);
  return fastest(await res.json());
}

// Every saved time on every track -> [{ track, name, time }] (for medals and "you got passed" alerts).
export async function allTimes() {
  if (!isOnline) return [];
  const res = await fetch(`${base()}/rest/v1/times?select=track,name,time&order=time.asc&limit=5000`, { headers: { apikey: SUPABASE_KEY } });
  if (!res.ok) throw new Error(`Leaderboard error ${res.status}`);
  return res.json();
}

export async function topBoth(track) {
  const [week, all] = await Promise.all([topTimes(track, 'week'), topTimes(track, 'all')]);
  return { week, all };
}

// Would this time put `name` on the board? A racer already on it only counts if they beat their own time.
export function qualifies(list, time, name) {
  const mine = list.find((e) => nameKey(e.name) === nameKey(name));
  if (mine) return time < mine.time;
  return list.length < TOP_N || time < list[list.length - 1].time;
}

// Writes go through the submit-time Edge Function, which checks the time and name.
// Throws an Error whose message can be shown to the player when the time is refused.
// A racer's ghost on a track (the replay of their board time) -> { name, time, body, samples, air } or null.
export async function ghostOf(track, name) {
  if (!isOnline) return null;
  const res = await fetch(`${base()}/rest/v1/ghosts?track=eq.${encodeURIComponent(track)}&who=eq.${encodeURIComponent(nameKey(name))}&select=name,time,body,samples,air`, {
    headers: { apikey: SUPABASE_KEY },
  });
  if (!res.ok) throw new Error(`Ghost error ${res.status}`);
  return (await res.json())[0] || null;
}

export async function submitTime(track, name, time, path = [], ghost = null, car = 'racer') {
  const entry = { name: name.slice(0, 16), time: Math.round(time * 1000) / 1000, body: car, date: new Date().toISOString() };
  if (!isOnline) {
    // keep whatever is still on either board
    const all = [...readLocal(track), entry];
    const keep = new Set([...fastest(all), ...fastest(thisWeek(all))]);
    localStorage.setItem(localKey(track), JSON.stringify(all.filter((e) => keep.has(e))));
    return;
  }
  const res = await fetch(`${base()}/functions/v1/submit-time`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ track, name: entry.name, time: entry.time, path, car, ...(ghost ? { ghost } : {}) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Leaderboard error ${res.status}`), { refused: res.status < 500 });
}

// Personal best on this device, whatever the boards say.
export function personalBest(track) {
  const v = parseFloat(localStorage.getItem(`pr_best_${track}`));
  return Number.isFinite(v) ? v : null;
}
export function savePersonalBest(track, time) {
  const best = personalBest(track);
  if (best == null || time < best) { localStorage.setItem(`pr_best_${track}`, String(time)); return true; }
  return false;
}
