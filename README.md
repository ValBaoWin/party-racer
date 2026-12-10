# Party Racer

A 3D low-poly party racing game you play in the browser with friends. Make a party, send the 4-letter
code or the invite link, pick a track, and race with a chase camera behind your car. Works on computers and phones.

- **8 tracks**: Sunny Meadow, Pine Twister (hills), Neon City (night highway on stilts), Desert Eight (figure-eight
  with a bridge), Frosty Lake (ice), Candy Canyon, Volcano Ridge (steep climbs, lava), Tropical Bay (island coast)
- **2 modes**: 🏁 Straight Race (pure driving) or 🎉 Fun Mode (item boxes: rocket boost, bomb, oil slick, shield, zap)
- **1–5 laps**, up to **8 racers** per party, solo practice if you're alone
- Controls: arrows / WASD to drive, Space to use an item, C to switch camera (chase / far / top-down). Phones get on-screen buttons.
- 3D graphics use three.js, loaded from a CDN, so players need an internet connection.

## Run it on your computer

Needs only Python 3, with no packages to install.

```bash
python3 server.py
```

Open http://localhost:3000. Anyone on the **same Wi-Fi** can join at `http://<your-computer's-IP>:3000`.

## Play with friends over the internet

**Quick and temporary:** keep the server running and open a tunnel in a second terminal:

```bash
brew install cloudflared
cloudflared tunnel --url http://localhost:3000
```

It prints an `https://….trycloudflare.com` link. Open that link yourself, create a party, and share the invite.

**Permanent and free (Render):** push this folder to a GitHub repo, then on render.com choose
*New → Blueprint* and pick the repo (it reads `render.yaml`). You'll get a permanent link like
`https://party-racer.onrender.com`. Free servers sleep when idle, so the first visit can take ~30 seconds.

## Files

- `server.py`: web server plus party/race logic (WebSockets, standard library only)
- `public/maps.js`: track layouts. Add a track by adding an entry here, plus its box-row count in `MAPS` in `server.py`
- `public/track.js`: turns track points into a smooth road and handles lap progress
- `public/game.js`: lobby, driving physics, items, networking, HUD
- `public/render3d.js`: the 3D world (track, scenery, cars, chase camera, effects)
