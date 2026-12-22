**English** | [Русский](README.ru.md)

# Groovefold

[![Install with an agent](docs/install-en.svg)](docs/install-en.md)

A lightweight, multi-theme web player for [Navidrome](https://www.navidrome.org/) (0.63+) with a built-in BFF proxy, full WebUI feature coverage, and keyboard controls that work on both QWERTY and Cyrillic layouts.

No React build step, no Node toolchain in production — just a small `aiohttp` proxy and plain HTML/CSS/JS.

![Groovefold — Spotify theme](docs/screenshots/spotify.png)

## Why another Navidrome UI?

The stock Navidrome WebUI works well, especially for managing tags and settings, but daily listening feels cramped. Groovefold sits next to Navidrome instead of replacing it: you get a cleaner listening interface with three genuinely different layouts, while `/app/` stays right where it is whenever you want the original UI.

Instead of handing Navidrome JWTs or Subsonic tokens to browser JavaScript, Groovefold terminates authentication on the server side and stores only an opaque `HttpOnly; SameSite=Strict` session cookie in the browser.

## Themes

Switching themes changes layout structure, navigation placement, and player position — not just an accent color.

| Spotify | Deezer | Apple Music |
| --- | --- | --- |
| Left sidebar, bottom player | Horizontal top nav, reversed hero | Top player bar, hairline layout |
| ![Spotify theme](docs/screenshots/spotify.png) | ![Deezer theme](docs/screenshots/deezer.png) | ![Apple Music theme](docs/screenshots/apple.png) |

All three layouts support light and dark modes. Switching layouts preserves your mode.

## Features

- **Home**: album of the day, live now-playing strip (with one-click play and follow), recently added, recently played, most played, and random picks.
- **Live listeners & Follow mode**: dedicated `Слушают` view that polls `getNowPlaying` every few seconds, shows a live listener count in the header and sidebar, lets you jump straight into what someone is playing, or follow them so Groovefold switches tracks along with them automatically. Sends periodic `now playing` heartbeats while you listen.
- **Albums & Songs**: filter presets (recent, frequent, random, top rated, starred), genre filter, sorting, grid/list toggle for albums, real server-side pagination via `X-Total-Count`.
- **Album & Artist pages**: cover lightbox, multi-disc grouping, star & 5-star ratings, notes/biographies, top tracks, artist radio (`getSimilarSongs2`), similar artists, ZIP downloads.
- **Genres & Folders**: genre directory with counts and a hierarchical folder browser built from track paths.
- **Playlists**: create, edit metadata/visibility, delete, add/remove/reorder tracks, export `.m3u8`, download ZIP, smart playlist badge.
- **Queue & Lyrics drawer**: slide-over panel with queue reordering, shuffle, save queue as playlist, server queue sync (`/api/queue`), and synced LRC / plain lyrics with click-to-seek.
- **Internet Radio & Shares**: full CRUD for radio stations (with live stream indicator) and public share links with copy button, expiration date, and download toggle.
- **Playback**: raw streaming with automatic fallback to MP3 320 kbps on error, Opus (`96–256`) and MP3 (`128–320`) transcoding presets, ReplayGain (track/album), MediaSession metadata with artwork, live `now playing` + scrobbling (works with Navidrome plugins like Discord Rich Presence).
- **Integrations & Admin**: Last.fm / ListenBrainz linking, per-player transcoding/bitrate settings, technical track inspector (plus raw tags for admins), scan status and quick/full scan triggers, user CRUD, missing-files purge, plugin enable/disable and rescan.
- **Mobile ready**: responsive layout down to phone width with a bottom tab bar.

> Note: the interface strings are currently in Russian.

## Keyboard shortcuts

Letter shortcuts bind to physical key positions (`KeyboardEvent.code`), so they work identically on Russian (ЙЦУКЕН) and English (QWERTY) layouts. Shortcuts are ignored while typing inside inputs, textareas, or selects (except `Esc`).

| Key | Action |
| --- | --- |
| `Space` / `K` | Play / Pause |
| `←` / `J` | Seek back 10s (`Shift` for 30s) |
| `→` / `L` | Seek forward 10s (`Shift` for 30s) |
| `N` / `]` | Next track |
| `P` / `[` | Previous track (restarts track if past 4s) |
| `↑` / `↓` | Volume ±5% |
| `M` | Mute / Unmute |
| `0`–`9` | Jump to 0%–90% of track |
| `S` | Toggle shuffle |
| `R` | Cycle repeat (off → queue → track) |
| `F` | Toggle favourite |
| `Q` | Toggle queue drawer |
| `T` | Toggle lyrics drawer |
| `/` | Focus search |
| `?` | Open shortcuts help dialog |
| `Esc` | Close lightbox / dialog / drawer, or blur search |

## Quick start (Docker)

```bash
git clone https://github.com/p0lymatic/groovefold.git
cd groovefold
cp .env.example .env
```

Edit `.env` and set `NAVIDROME_URL` to your Navidrome instance (for example `http://host.docker.internal:4533` or `http://navidrome:4533` on a shared Docker network), then start:

```bash
docker compose up -d --build
```

Open `http://localhost:8080`. Health check is available at `/healthz`.

If you want to run Navidrome and Groovefold together in one Compose file, uncomment the `navidrome` block in `docker-compose.yml` and set your music path.

## Running behind HTTPS (Nginx)

1. Set these environment variables in production:
   - `PLAYER_ORIGIN=https://music.example.com` (exact origin checked on every mutating request)
   - `COOKIE_SECURE=1` (enables `__Secure-groovefold` cookie with `Secure` flag)
   - `COOKIE_PATH=/listen/` if mounted under `/listen/`, or `/` on its own subdomain
2. Use the ready template in [nginx/groovefold.conf](nginx/groovefold.conf) to serve Groovefold as the default page at `/` while keeping classic Navidrome accessible at `/app/`, `/rest/`, `/api/`, `/auth/`, and `/share/`.
3. Reload Nginx after running `nginx -t`.

## Running with Python directly

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

SERVE_STATIC=1 \
NAVIDROME_URL=http://127.0.0.1:4533 \
COOKIE_SECURE=0 \
PORT=8080 \
python -BI server.py
```

Behind a reverse proxy that serves `public/` itself and mounts only the API, leave `SERVE_STATIC=0` and optionally set `PLAYER_SOCKET=/run/groovefold/api.sock`.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `NAVIDROME_URL` | `http://127.0.0.1:4343` | Internal URL of your Navidrome server (no trailing slash). |
| `PLAYER_ORIGIN` | *(empty)* | Exact allowed `Origin` for `POST`/`PUT`/`DELETE`. When empty, falls back to matching the request `Host`. |
| `SERVE_STATIC` | `0` | Set to `1` to serve `public/` and mount API routes under `/api/` (Docker/standalone mode). |
| `STATIC_DIR` | `./public` | Path to static frontend files when `SERVE_STATIC=1`. |
| `PLAYER_SOCKET` | *(empty)* | Unix socket path to listen on instead of TCP `HOST:PORT`. |
| `HOST` | `0.0.0.0` | TCP bind address when `PLAYER_SOCKET` is empty. |
| `PORT` | `8080` | TCP port when `PLAYER_SOCKET` is empty. |
| `COOKIE_SECURE` | `1` | `1` sets `Secure` and uses `__Secure-groovefold`; set `0` only for local HTTP. |
| `COOKIE_PATH` | `/` | Cookie path (`/` standalone, `/listen/` under subpath). |
| `CLASSIC_URL` | `/app/` | Link to the classic Navidrome UI. |
| `UPLOAD_URL` | *(empty)* | Optional external uploader URL; hidden when empty. |
| `REGISTER_URL` | *(empty)* | Optional registration link shown on the login screen (e.g. a Telegram bot); hidden when empty. |
| `REGISTER_LABEL` | *(empty)* | Custom button text for `REGISTER_URL`. |
| `SESSION_FILE` | *(empty)* | Optional JSON file path to persist sessions across restarts (`0600`). |

## Security notes

- The browser never receives Navidrome JWTs, Subsonic salts, or tokens — they stay in `server.py` behind an `HttpOnly; SameSite=Lax` cookie (`30d` sliding expiry, validated against Navidrome on refresh).
- All `POST`/`PUT`/`DELETE` calls require both `X-Player: 1` and a valid `Origin`.
- Native `/api/*` forwarding uses an explicit resource allowlist; admin-only resources (`user`, `library`, `missing`, `plugin`, `inspect`) return `403` for non-admin sessions.
- Path traversal segments and unknown Subsonic methods are rejected.
- Login attempts are rate-limited per client IP (`12 / min`).
- When serving over HTTPS, keep `COOKIE_SECURE=1` and set `PLAYER_ORIGIN`.

Set `SESSION_FILE` (enabled by default in `docker-compose.yml` via a named volume) to keep users signed in across restarts and updates.

## Credits

- [Navidrome](https://www.navidrome.org/) — the music server and API powering everything underneath.
- [Lucide](https://lucide.dev/) — icon set (license in `public/lucide-license.txt`).
- [unslop](https://github.com/heydamir/unslop) — design discipline and motion rules used while cleaning up the UI.

## License

Groovefold is licensed under the [GNU Affero General Public License v3.0](LICENSE). Third-party components keep their own licenses.

### Admin file management

Disabled by default. Set `MUSIC_ROOT=/music` in .env and uncomment the Groovefold bind mount `/path/to/your/music:/music:rw` with the actual Navidrome music directory. Outside Docker use Linux, Python 3.11+ and an absolute MUSIC_ROOT environment variable. Grant the player write access to directories. Navidrome can keep its read-only mount.

All admins can permanently delete any file or entire folder under this root via **Админ → Файлы**. Mount only music and keep backups. Editing MP3, FLAC, Ogg Vorbis, Opus and M4A tags needs room for a temporary copy. The player requests a Navidrome scan after changes.

### Updating the interface

With SERVE_STATIC=1 (the Docker default), select **Админ → Система → Обновить из GitHub**. The server downloads the UI assets from public on the main branch of p0lymatic/groovefold. The page reloads, interrupting playback. Other users see the changes on reload. Server API changes require a full installation update.

The server stores ui.json beside SESSION_FILE (in /data by default with Docker) or in ~/.groovefold. To restore the bundled UI, rename ui.json and restart Groovefold. Changes to the bundled UI invalidate the cache.
