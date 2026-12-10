# Party Racer

A 3D low-poly party racing game you play in the browser with friends. Make a party, send the 4-letter
code or the invite link, pick a track, and race with a chase camera behind your car. Works on computers and phones
(Safari, Chrome, Firefox, Edge).

- **8 tracks**: Sunny Meadow, Pine Twister (hills), Neon City (night highway on stilts), Desert Eight (figure-eight
  with a bridge), Frosty Lake (ice), Candy Canyon, Volcano Ridge (steep climbs, lava), Tropical Bay (island coast)
- **2 modes**: 🏁 Straight Race (pure driving) or 🎉 Fun Mode (item boxes: rocket boost, bomb, oil slick, shield, zap)
- **1–5 laps**, up to **8 racers** per party
- **⏱ Solo time trial**: pick a track, see its top 5 times, enter your name and race 3 laps. Beat a top-5 time to get on the board.
- Controls: arrows / WASD to drive, Space to use an item, C to switch camera (chase / far / top-down). Phones get on-screen buttons.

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
3. In **Project Settings → API**, copy the **Project URL** and the **anon / publishable** key into `config.js`.

The anon key is meant to be public. The table only allows reading and adding times; nobody can edit or delete them.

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
- `leaderboard.js`, `config.js`, `supabase-setup.sql`: time-trial top 5 (on-device, or online with Supabase)
- `maps.js`: track layouts. Add a track by adding an entry here
- `track.js`: turns track points into a smooth road with hills and handles lap progress
