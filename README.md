# Party Racer

A 3D low-poly party racing game you play in the browser with friends. Make a party, send the 4-letter
code or the invite link, pick a track, and race with a chase camera behind your car. Works on computers and phones
(Safari, Chrome, Firefox, Edge).

- **17 tracks in two seasons**:
  - **Season 1**: Sunny Meadow, Pine Twister (hills), Neon City (night highway on stilts), Desert Eight (figure-eight
    with a bridge), Frosty Lake (ice), Candy Canyon, Volcano Ridge (steep climbs, lava), Tropical Bay (island coast)
  - **Season 2**: longer tracks with loop-the-loops, corkscrews, jumps over gaps, boost pads, tunnels, water splashes,
    ice and sand patches and narrow ridges: Sunset Speedway, Glacier Pass, Neon Overdrive, Cloudtop Spiral,
    Canyon Rush, Harbor Docks, Autumn Ridge, Lava Core, Jungle Temple
- **2 modes**: 🏁 Straight Race (pure driving) or 🎉 Fun Mode (item boxes: rocket boost, bomb, oil slick, shield, zap)
- **1–5 laps**, up to **8 racers** per party
- **⏱ Solo time trial**: pick a track, see its top 5 times **this week** (resets Monday 00:00 UTC) and **all time**,
  enter your name and race 3 laps. Make either top 5 to get on that board.
- **👻 Ghost car**: race a see-through replay of your fastest run on each track, with a live "ahead/behind" timer.
  Ghosts are saved on your device.
- **🚗 5 car bodies**: Racer, Muscle, Buggy, Formula and Pickup, in any color. Looks only, so every car drives the same
  and times stay fair. Friends see your car in parties.
- Controls: arrows / WASD to drive, Space to use an item, C to switch camera (chase / far / top-down), R to restart a solo run. Phones get a joystick (drag on the left side: up = gas, down = brake, sideways = steer) plus BRAKE and item buttons.

## No server needed

The game is plain files. Multiplayer is peer-to-peer: the player who creates the party is the host, and their
browser runs the party. Friends connect straight to the host (WebRTC through [PeerJS](https://peerjs.com); its free
public service only helps browsers find each other). The host needs to keep the game open, or the party ends.

3D graphics (three.js) and PeerJS load from a CDN, so players need an internet connection.

## Put it online (GitHub Pages)

In the repo on GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)` → Save**.
The game will be at `https://<your-username>.github.io/party-racer/`. Free GitHub accounts need the repo to be
public for Pages.

## Online leaderboard (optional, free)

Out of the box, time-trial records are saved on each player's own device. To share one top 5 with everyone:

1. Make a free project at [supabase.com](https://supabase.com).
2. In the project, open **SQL Editor → New query**, paste everything from `supabase-setup.sql`, and click **Run**.
3. Deploy the Edge Function in `supabase/functions/submit-time` (it imports `names.js` from the repo root):
   ```bash
   supabase functions deploy submit-time --no-verify-jwt
   ```
4. In **Project Settings → API Keys**, copy the **Project URL** and the **publishable** key into `config.js`.

How it is protected:

- Row Level Security is on. Browsers can read only `track`, `name` and `time`. They cannot insert, update or delete.
- Every time goes through the `submit-time` Edge Function. It rejects unknown tracks, times faster than
  each track allows, bad names, and more than 6 submissions a minute from one address, then saves
  with the service role key, which never leaves Supabase.
- Names are checked by `names.js` (in the game, the party host and the Edge Function). It catches bad words
  disguised with numbers or symbols (sh1t, a$$), swapped letters (fcuk), stretched or spaced letters
  (fuuuck, f u c k), sound-alikes (phuk) and missing vowels (btch), without blocking normal words like
  Class, Cocktail or Scunthorpe. Add words to the lists at the top of `names.js` (and redeploy the function).

The publishable key is meant to be public.

## Run it on your computer

Any static file server works, for example:

```bash
python3 -m http.server 3000
```

Then open http://localhost:3000.

## Files

- `index.html`, `style.css`: screens and styling
- `game.js`: lobby, driving physics, items, peer-to-peer networking, HUD
- `party.js`: party rules (lobby, race start, items, results), run in the host's browser
- `render3d.js`: the 3D world (track, scenery, cars, chase camera, effects)
- `leaderboard.js`, `config.js`, `supabase-setup.sql`, `supabase/functions/submit-time`: time-trial top 5 (on-device, or online with Supabase)
- `names.js`: player-name filter
- `maps.js`: track layouts. Add a track by adding an entry here
- `track.js`: turns track points into a smooth road with hills and handles lap progress
