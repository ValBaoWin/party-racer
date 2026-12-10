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

function api(path, options = {}) {
  return fetch(`${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', ...options.headers },
  }).then((res) => {
    if (!res.ok) throw new Error(`Leaderboard error ${res.status}`);
    return res.status === 204 || res.status === 201 ? null : res.json();
  });
}

// -> [{ name, time, date }] fastest first
export async function topTimes(track) {
  if (!isOnline) return readLocal(track);
  const rows = await api(`times?track=eq.${encodeURIComponent(track)}&select=name,time,created_at&order=time.asc&limit=${TOP_N}`);
  return rows.map((r) => ({ name: r.name, time: r.time, date: r.created_at }));
}

export const qualifies = (list, time) => list.length < TOP_N || time < list[list.length - 1].time;

export async function submitTime(track, name, time) {
  const entry = { name: name.slice(0, 16), time: Math.round(time * 1000) / 1000, date: new Date().toISOString() };
  if (!isOnline) {
    const list = [...readLocal(track), entry].sort((a, b) => a.time - b.time).slice(0, TOP_N);
    localStorage.setItem(localKey(track), JSON.stringify(list));
    return;
  }
  await api('times', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ track, name: entry.name, time: entry.time }) });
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
