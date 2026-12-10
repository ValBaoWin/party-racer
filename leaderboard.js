// Time-trial leaderboard: top 5 times per track.
// With SUPABASE_URL and SUPABASE_KEY set in config.js, times are shared online with everyone.
// Without them, the board is saved on this device only.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const TOP_N = 5;
export const isOnline = Boolean(SUPABASE_URL && SUPABASE_KEY);

const localKey = (track) => `pr_times_${track}`;
const readLocal = (track) => {
  try { return JSON.parse(localStorage.getItem(localKey(track))) || []; } catch (e) { return []; }
};

const base = () => SUPABASE_URL.replace(/\/$/, '');

// Reads go straight to the table (browsers may only read track, name, time).
export async function topTimes(track) {
  if (!isOnline) return readLocal(track);
  const res = await fetch(`${base()}/rest/v1/times?track=eq.${encodeURIComponent(track)}&select=name,time&order=time.asc&limit=${TOP_N}`, {
    headers: { apikey: SUPABASE_KEY },
  });
  if (!res.ok) throw new Error(`Leaderboard error ${res.status}`);
  return res.json();
}

export const qualifies = (list, time) => list.length < TOP_N || time < list[list.length - 1].time;

// Writes go through the submit-time Edge Function, which checks the time and name.
// Throws an Error whose message can be shown to the player when the time is refused.
export async function submitTime(track, name, time) {
  const entry = { name: name.slice(0, 16), time: Math.round(time * 1000) / 1000 };
  if (!isOnline) {
    const list = [...readLocal(track), entry].sort((a, b) => a.time - b.time).slice(0, TOP_N);
    localStorage.setItem(localKey(track), JSON.stringify(list));
    return;
  }
  const res = await fetch(`${base()}/functions/v1/submit-time`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ track, name: entry.name, time: entry.time }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Leaderboard error ${res.status}`), { refused: res.status < 500 });
}

// Personal best on this device, whatever the board says.
export function personalBest(track) {
  const v = parseFloat(localStorage.getItem(`pr_best_${track}`));
  return Number.isFinite(v) ? v : null;
}
export function savePersonalBest(track, time) {
  const best = personalBest(track);
  if (best == null || time < best) { localStorage.setItem(`pr_best_${track}`, String(time)); return true; }
  return false;
}
