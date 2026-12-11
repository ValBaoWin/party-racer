// submit-time: the only way a time-trial result gets onto the leaderboard.
// The browser sends { track, name, time, path } after every finished run (path = the replay, x and y every
// 0.05 s). This function checks them, replays the run against the track (check-run.js), records
// the run in the private runs table, and adds it to the board if it makes the top 5. It writes with the
// project's secret (service role) key, which never leaves Supabase. Clients cannot write to the table.
//
// Deploy:  supabase functions deploy submit-time --no-verify-jwt
// (--no-verify-jwt because the game calls it with the public publishable key, not a user login)

import { cleanName, nameProblem } from '../../../names.js';
import '../../../maps.js'; // sets globalThis.MAPS (when bundled for the dashboard: (this) -> (globalThis))
import '../../../track.js'; // sets globalThis.getTrack
import { checkRun } from './check-run.js';

const LAPS = 3;
const TOP_N = 5;
// Fastest believable 3-lap time per track, in seconds: 75% of driving the center line at top speed.
const FASTEST = {
  meadow: 33, forest: 45, neon: 53, desert: 48, frost: 53, candy: 59, volcano: 62, bay: 46,
  // season 2
  speedway: 63, glacier: 88, overdrive: 82, cloudtop: 59, canyon: 67, harbor: 54, autumn: 59, lavacore: 69, jungle: 66,
};
const SLOWEST = 3600;
const PER_MINUTE = 6; // submissions per IP per minute (best effort, per function instance)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const recent = new Map<string, number[]>();
function tooMany(ip: string) {
  const now = Date.now();
  const hits = (recent.get(ip) || []).filter((t) => now - t < 60_000);
  hits.push(now);
  recent.set(ip, hits);
  return hits.length > PER_MINUTE;
}

const secretKey = (() => {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    if (keys.default) return keys.default;
  } catch (_) { /* fall back to the legacy key */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
})();

const db = (path: string, init: RequestInit = {}) =>
  fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: secretKey!,
      // older service_role keys are JWTs and must also go in Authorization; new sb_secret_ keys must not
      ...(secretKey?.startsWith('ey') ? { Authorization: `Bearer ${secretKey}` } : {}),
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'Use POST' }, 405);

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return reply({ error: 'Too many times sent. Wait a minute and try again' }, 429);

  let body: { track?: unknown; name?: unknown; time?: unknown; path?: unknown };
  try { body = await req.json(); } catch (_) { return reply({ error: 'Bad request' }, 400); }

  const track = typeof body.track === 'string' && Object.hasOwn(FASTEST, body.track) ? body.track as keyof typeof FASTEST : null;
  if (!track) return reply({ error: 'Unknown track' }, 400);

  const time = body.time;
  if (typeof time !== 'number' || !Number.isFinite(time) || time < FASTEST[track] || time > SLOWEST) {
    return reply({ error: `That isn't a possible ${LAPS}-lap time for this track` }, 422);
  }

  // The replay must be a real 3-lap drive that fits the time (no speed hacks, shortcuts or made-up times).
  const refused = checkRun(track, time, body.path);
  if (refused) {
    console.warn('run refused', track, time, refused);
    const reloadHint = refused === 'Missing replay' ? '. Reload the page to get the latest version' : '';
    return reply({ error: `Time not saved: ${refused.toLowerCase()}${reloadHint}` }, 422);
  }

  const problem = nameProblem(body.name);
  if (problem) return reply({ error: problem }, 422);
  const name = cleanName(body.name);

  // Every valid run goes into the private runs table (never shown in the game), board or not.
  const logged = await db('runs', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ track, name, time: Math.round(time * 1000) / 1000 }),
  });
  if (!logged.ok) console.error('recording run failed', logged.status, await logged.text());

  // Save the time if it makes this week's top 5 or the all-time top 5. Each board shows one time per
  // racer (names compared ignoring case), so a racer already on a board only counts if they beat their own time.
  const weekStart = new Date(Date.now());
  weekStart.setUTCHours(0, 0, 0, 0);
  weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7)); // Monday 00:00 UTC
  const key = (n: string) => n.trim().toLowerCase();
  const boards = [`times?track=eq.${track}`, `times?track=eq.${track}&created_at=gte.${weekStart.toISOString()}`];
  for (const board of boards) {
    const res = await db(`${board}&select=name,time&order=time.asc&limit=200`);
    if (!res.ok) {
      console.error('reading top times failed', res.status, await res.text());
      return reply({ error: 'Leaderboard unavailable' }, 502);
    }
    const rows: { name: string; time: number }[] = await res.json();
    const seen = new Set<string>();
    const best = rows.filter((r) => !seen.has(key(r.name)) && seen.add(key(r.name)));
    const mine = best.find((r) => key(r.name) === key(name));
    const others = best.filter((r) => r !== mine);
    if (mine && time >= mine.time) continue;
    if (others.length < TOP_N || time < others[TOP_N - 1].time) return save(track, name, time);
  }
  return reply({ saved: false });
});

async function save(track: string, name: string, time: number) {
  const insert = await db('times', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ track, name, time: Math.round(time * 1000) / 1000 }),
  });
  if (!insert.ok) {
    console.error('saving time failed', insert.status, await insert.text());
    return reply({ error: 'Could not save the time' }, 502);
  }
  // This racer's slower times on this track are now beaten on both boards, so drop them.
  const like = name.replace(/[\\%_]/g, (c) => '\\' + c);
  const cleanup = await db(`times?track=eq.${track}&name=ilike.${encodeURIComponent(like)}&time=gt.${Math.round(time * 1000) / 1000}`, { method: 'DELETE' });
  if (!cleanup.ok) console.error('removing older times failed', cleanup.status, await cleanup.text());
  return reply({ saved: true });
}
