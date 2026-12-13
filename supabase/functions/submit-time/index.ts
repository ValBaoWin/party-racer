// submit-time: the only way a time-trial result gets onto the leaderboard.
// The browser sends { track, name, time, path, car } after every finished run (path = the replay, x and y every
// 0.05 s; car = which car it was driven with, since each car handles differently). This function checks them, replays the run against the track (check-run.js), records
// the run in the private runs table, and adds it to the board if it makes the top 5. A run that may be a new
// board time also sends { ghost: { samples, air } }: when the time goes on the board, that run is saved as the
// racer's ghost for the track (public ghosts table, one per racer per track), so everyone can race it. It writes with the
// project's secret (service role) key, which never leaves Supabase. Clients cannot write to the table.
//
// Deploy:  supabase functions deploy submit-time --no-verify-jwt
// (--no-verify-jwt because the game calls it with the public publishable key, not a user login)

import { cleanName, nameProblem } from '../../../names.js';
import '../../../maps.js'; // sets globalThis.MAPS and CARS (when bundled for the dashboard: (this) -> (globalThis))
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
// A daily track's fastest believable time, worked out the same way as FASTEST
const dailyById = (globalThis as any).dailyById as (id: string) => any;
const fastestFor = (map: any) => Math.floor(0.75 * (map.laps || LAPS) * (globalThis as any).getTrack(map).length / 520);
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

  let body: { track?: unknown; name?: unknown; time?: unknown; path?: unknown; ghost?: unknown; car?: unknown };
  try { body = await req.json(); } catch (_) { return reply({ error: 'Bad request' }, 400); }

  // Daily Challenge tracks (built from the date by maps.js) are accepted on their day and the morning after
  const daily = typeof body.track === 'string' ? dailyById(body.track) : null;
  const track = typeof body.track === 'string' && (Object.hasOwn(FASTEST, body.track) || daily) ? body.track : null;
  if (!track) return reply({ error: 'Unknown track' }, 400);
  const fastest = daily ? fastestFor(daily) : FASTEST[track as keyof typeof FASTEST];

  const time = body.time;
  if (typeof time !== 'number' || !Number.isFinite(time) || time < fastest || time > SLOWEST) {
    return reply({ error: `That isn't a possible ${daily ? daily.laps : LAPS}-lap time for this track` }, 422);
  }

  // The replay must be a real 3-lap drive that fits the time (no speed hacks, shortcuts or made-up times).
  // Each car has its own limits. Games from before cars had their own handling send no car: those drove
  // like the Racer.
  const CARS = (globalThis as unknown as { CARS: Record<string, unknown> }).CARS;
  const car = typeof body.car === 'string' && Object.hasOwn(CARS, body.car) ? body.car : 'racer';
  const refused = checkRun(track, time, body.path, car);
  if (refused) {
    console.warn('run refused', track, car, time, refused);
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
    body: JSON.stringify({ track, name, time: Math.round(time * 1000) / 1000, body: car }),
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
    if (others.length < TOP_N || time < others[TOP_N - 1].time) return save(track, name, time, car, body.ghost, body.path as number[]);
  }
  return reply({ saved: false });
});

async function save(track: string, name: string, time: number, car: string, ghost: unknown, path: number[]) {
  const insert = await db('times', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ track, name, time: Math.round(time * 1000) / 1000, body: car }),
  });
  if (!insert.ok) {
    console.error('saving time failed', insert.status, await insert.text());
    return reply({ error: 'Could not save the time' }, 502);
  }
  // This racer's slower times on this track are now beaten on both boards, so drop them.
  const like = name.replace(/[\\%_]/g, (c) => '\\' + c);
  const cleanup = await db(`times?track=eq.${track}&name=ilike.${encodeURIComponent(like)}&time=gt.${Math.round(time * 1000) / 1000}`, { method: 'DELETE' });
  if (!cleanup.ok) console.error('removing older times failed', cleanup.status, await cleanup.text());
  if (track.startsWith('daily-')) await dropOldDailies();
  // The run itself becomes this racer's ghost for the track.
  if (!ghost) console.warn('board time sent no ghost (old game?)', track, time);
  else await saveGhost(track, name, time, ghost, path, car);
  return reply({ saved: true });
}

// The ghost is the same drive as the checked replay: [x, y, angle, progress] for every replay sample, the car's
// height on samples where it was flying off a jump. Its car is the one the run was checked with.
function ghostFrom(raw: unknown, path: number[], car: string) {
  if (!raw || typeof raw !== 'object') return null;
  const { samples, air } = raw as { samples?: unknown; air?: unknown };
  const n = path.length / 2;
  if (!Array.isArray(samples) || samples.length !== n * 4) return null;
  for (let k = 0; k < n; k++) {
    if (samples[k * 4] !== path[k * 2] || samples[k * 4 + 1] !== path[k * 2 + 1]) return null;
    const a = samples[k * 4 + 2], tp = samples[k * 4 + 3];
    if (typeof a !== 'number' || !Number.isFinite(a) || Math.abs(a) > 1e4) return null;
    if (typeof tp !== 'number' || !Number.isFinite(tp) || Math.abs(tp) > 1e6) return null;
  }
  const heights: Record<string, number> = {};
  if (air != null) {
    if (typeof air !== 'object' || Array.isArray(air)) return null;
    for (const [k, z] of Object.entries(air as Record<string, unknown>)) {
      if (!/^\d+$/.test(k) || Number(k) >= n || typeof z !== 'number' || !Number.isFinite(z) || Math.abs(z) > 5000) return null;
      heights[k] = z;
    }
  }
  return { samples, air: heights, body: car };
}

// Daily tracks last a day: once a new day has times, the times and ghosts of the days before yesterday go.
async function dropOldDailies() {
  const keep = 'daily-' + (globalThis as any).dailyKey(new Date(Date.now() - 24 * 3600e3));
  for (const table of ['times', 'ghosts']) {
    const res = await db(`${table}?track=like.daily-*&track=lt.${keep}`, { method: 'DELETE' });
    if (!res.ok) console.error(`removing old daily ${table} failed`, res.status, await res.text());
  }
}

async function saveGhost(track: string, name: string, time: number, raw: unknown, path: number[], car: string) {
  const ghost = ghostFrom(raw, path, car);
  if (!ghost) { console.warn('ghost refused: it does not match the replay', track, time); return; }
  // one ghost per racer per track (who: the name ignoring case), replaced by their next board time
  const who = name.trim().toLowerCase();
  const res = await db('ghosts?on_conflict=track,who', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ track, who, name, time: Math.round(time * 1000) / 1000, ...ghost, created_at: new Date().toISOString() }),
  });
  if (!res.ok) console.error('saving ghost failed', res.status, await res.text());
}
