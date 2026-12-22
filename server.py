import io
import zipfile
import json
import uuid
import os
import secrets
import tempfile
import time
from pathlib import Path
from urllib.parse import quote, urlsplit
from aiohttp import web, ClientSession, ClientTimeout, ClientError, DummyCookieJar

ND = os.getenv("NAVIDROME_URL", "http://127.0.0.1:4343").rstrip("/")
PLAYER_ORIGIN = os.getenv("PLAYER_ORIGIN", "").rstrip("/")
SERVE_STATIC = os.getenv("SERVE_STATIC", "0") == "1"
STATIC_DIR = Path(os.getenv("STATIC_DIR", str(Path(__file__).with_name("public"))))
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "1") == "1"
COOKIE_NAME = "__Secure-groovefold" if COOKIE_SECURE else "groovefold"
COOKIE_PATH = os.getenv("COOKIE_PATH", "/")
CLASSIC_URL = os.getenv("CLASSIC_URL", "/app/")
UPLOAD_URL = os.getenv("UPLOAD_URL", "")
REGISTER_URL = os.getenv("REGISTER_URL", "")
REGISTER_LABEL = os.getenv("REGISTER_LABEL", "")
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8080"))
SOCKET = os.getenv("PLAYER_SOCKET", "")
SESSION_FILE = os.getenv("SESSION_FILE", "")

SESSION_TTL = 30 * 86400
MAX_SESSIONS = 1000
MAX_LOGIN_ATTEMPTS = 12
LOGIN_WINDOW = 60

sessions = {}
attempts = {}

READ_METHODS = {
    "getAlbumList2": "type size offset fromYear toYear genre musicFolderId",
    "getAlbum": "id",
    "getArtist": "id",
    "getArtists": "musicFolderId",
    "getArtistInfo2": "id count includeNotPresent",
    "getAlbumInfo2": "id",
    "getTopSongs": "artist count",
    "getSimilarSongs2": "id count",
    "getStarred2": "musicFolderId",
    "getPlaylists": "username",
    "getPlaylist": "id",
    "search3": "query artistCount artistOffset albumCount albumOffset songCount songOffset musicFolderId",
    "getRandomSongs": "size genre fromYear toYear musicFolderId",
    "getSongsByGenre": "genre count offset musicFolderId",
    "getGenres": "",
    "getLyricsBySongId": "id",
    "getNowPlaying": "",
    "getSong": "id",
    "getScanStatus": "",
    "getMusicFolders": "",
    "getIndexes": "musicFolderId ifModifiedSince",
    "getMusicDirectory": "id",
    "getInternetRadioStations": "",
    "getShares": "",
    "getPlayQueue": "",
    "stream": "id format maxBitRate timeOffset estimateContentLength",
    "download": "id",
    "getCoverArt": "id size",
}

WRITE_METHODS = {
    "star": "id albumId artistId",
    "unstar": "id albumId artistId",
    "setRating": "id rating",
    "scrobble": "id time submission",
    "createPlaylist": "name songId",
    "updatePlaylist": "playlistId name comment public songIdToAdd songIndexToRemove",
    "deletePlaylist": "id",
    "createInternetRadioStation": "streamUrl name homepageUrl",
    "updateInternetRadioStation": "id streamUrl name homepageUrl",
    "deleteInternetRadioStation": "id",
    "createShare": "id description expires",
    "updateShare": "id description expires",
    "deleteShare": "id",
    "savePlayQueue": "id current position",
    "startScan": "fullScan",
    "jukeboxControl": "action index offset gain",
}

ALL_METHODS = {**READ_METHODS, **WRITE_METHODS}

ND_USER_RESOURCES = {
    "song",
    "album",
    "artist",
    "genre",
    "playlist",
    "radio",
    "share",
    "player",
    "queue",
    "transcoding",
    "lastfm",
    "listenbrainz",
    "tag",
    "keepalive",
}
ND_ADMIN_RESOURCES = {
    "user",
    "library",
    "missing",
    "plugin",
    "inspect",
}
ND_METHODS = {"GET", "POST", "PUT", "DELETE"}

STATIC_CSP = (
    "default-src 'self'; "
    "img-src 'self' data: https: http:; "
    "media-src 'self' https: http:; "
    "style-src 'self' 'unsafe-inline'; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "base-uri 'none'; "
    "form-action 'self'"
)


def _prune_sessions(now):
    changed = False
    for key in list(sessions):
        if sessions[key]["expires"] < now:
            sessions.pop(key, None)
            changed = True
    if changed:
        _save_sessions()


def _load_sessions():
    if not SESSION_FILE:
        return
    p = Path(SESSION_FILE)
    if not p.is_file():
        return
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        now = time.time()
        loaded = {}
        if isinstance(raw, dict):
            for sid, item in raw.items():
                if (
                    isinstance(sid, str)
                    and isinstance(item, dict)
                    and item.get("expires", 0) > now
                    and isinstance(item.get("auth"), dict)
                    and isinstance(item.get("user"), dict)
                ):
                    loaded[sid] = item
        sessions.clear()
        sessions.update(loaded)
    except Exception:
        pass


def _save_sessions():
    if not SESSION_FILE:
        return
    p = Path(SESSION_FILE)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".sessions.", dir=str(p.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(sessions, f)
            os.chmod(tmp, 0o600)
            os.replace(tmp, p)
        except Exception:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
    except Exception:
        pass


def _set_session_cookie(resp, sid):
    resp.set_cookie(
        COOKIE_NAME,
        sid,
        secure=COOKIE_SECURE,
        httponly=True,
        samesite="Lax",
        path=COOKIE_PATH,
        max_age=SESSION_TTL,
    )


def _clear_session_cookie(resp):
    resp.set_cookie(
        COOKIE_NAME,
        "",
        max_age=0,
        expires="Thu, 01 Jan 1970 00:00:00 GMT",
        secure=COOKIE_SECURE,
        httponly=True,
        samesite="Lax",
        path=COOKIE_PATH,
    )


def _check_csrf(req):
    if req.headers.get("X-Player") != "1":
        raise web.HTTPForbidden()
    origin = req.headers.get("Origin", "")
    if not origin:
        raise web.HTTPForbidden()
    if PLAYER_ORIGIN:
        if origin != PLAYER_ORIGIN:
            raise web.HTTPForbidden()
        return
    parsed = urlsplit(origin)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise web.HTTPForbidden()
    req_host = req.headers.get("X-Forwarded-Host") or req.headers.get("Host") or ""
    if parsed.netloc != req_host:
        raise web.HTTPForbidden()


def _get_session(req):
    now = time.time()
    _prune_sessions(now)
    sid = req.cookies.get(COOKIE_NAME, "")
    if sid and sid in sessions:
        return sid, sessions[sid]
    return "", None


def _build_params(auth, allowed_keys, source):
    pairs = [(k, str(v)) for k, v in auth.items()]
    allowed = set(allowed_keys.split())
    if isinstance(source, dict):
        for key in allowed:
            if key not in source:
                continue
            val = source[key]
            if val is None:
                continue
            if isinstance(val, list):
                for item in val:
                    if item is not None:
                        pairs.append((key, "true" if item is True else "false" if item is False else str(item)))
            elif isinstance(val, bool):
                pairs.append((key, "true" if val else "false"))
            else:
                pairs.append((key, str(val)))
    else:
        for key in allowed:
            if hasattr(source, "getall"):
                for item in source.getall(key, []):
                    pairs.append((key, str(item)))
            elif key in source:
                pairs.append((key, str(source[key])))
    return pairs


def _public_config():
    return {
        "classicUrl": CLASSIC_URL,
        "uploadUrl": UPLOAD_URL,
        "registerUrl": REGISTER_URL,
        "registerLabel": REGISTER_LABEL,
        "appName": "Groovefold",
        "uiUpdate": SERVE_STATIC,
        "musicTagFormats": sorted(TAG_FORMATS) if music_enabled() else [],
    }


def _update_jwt(sess, headers):
    refreshed = headers.get("X-ND-Authorization")
    if refreshed:
        tok = refreshed.strip()
        if tok.lower().startswith("bearer "):
            tok = tok[7:].strip()
        if tok and tok != sess.get("jwt"):
            sess["jwt"] = tok
            _save_sessions()


async def lifecycle(app):
    _load_sessions()
    async with ClientSession(
        cookie_jar=DummyCookieJar(),
        timeout=ClientTimeout(total=None, sock_connect=5, sock_read=120),
    ) as client:
        app["client"] = client
        yield


async def healthz(_req):
    return web.Response(text="ok\n", content_type="text/plain")


async def config_handler(_req):
    return web.json_response(_public_config())


async def subsonic_api(req):
    name = req.match_info["name"]
    if name == "config":
        if req.method != "GET":
            raise web.HTTPMethodNotAllowed(req.method, ["GET"])
        return web.json_response(_public_config())

    client = req.app["client"]
    writing = name in WRITE_METHODS or name in ("login", "logout")
    expected_method = "POST" if writing else "GET"
    if req.method != expected_method:
        raise web.HTTPMethodNotAllowed(req.method, [expected_method])
    if writing:
        _check_csrf(req)

    mono_now = time.monotonic()
    wall_now = time.time()
    sid, sess = _get_session(req)
    try:
        if name == "logout":
            if sid:
                sessions.pop(sid, None)
                _save_sessions()
            resp = web.json_response({})
            _clear_session_cookie(resp)
            return resp

        if name == "login":
            if len(sessions) >= MAX_SESSIONS:
                raise web.HTTPServiceUnavailable()
            source = (
                req.headers.get("X-Player-IP")
                or req.headers.get("X-Real-IP")
                or req.remote
                or "local"
            )
            for k in list(attempts):
                if attempts[k][0] < mono_now:
                    attempts.pop(k, None)
            expires, count = attempts.get(source, (mono_now + LOGIN_WINDOW, 0))
            if count >= MAX_LOGIN_ATTEMPTS:
                raise web.HTTPTooManyRequests()
            attempts[source] = (expires, count + 1)

            data = await req.json()
            username = data["username"]
            password = data["password"]
            if not isinstance(username, str) or not isinstance(password, str):
                raise ValueError("invalid credentials payload")

            async with client.post(
                ND + "/auth/login",
                json={"username": username, "password": password},
                allow_redirects=False,
            ) as r:
                if r.status != 200:
                    raise web.HTTPUnauthorized()
                result = await r.json()

            attempts.pop(source, None)
            auth = {
                "u": result["username"],
                "t": result["subsonicToken"],
                "s": result["subsonicSalt"],
                "v": "1.16.1",
                "c": "Groovefold",
                "f": "json",
            }
            user_info = {
                "id": result.get("id", ""),
                "username": result["username"],
                "name": result.get("name") or result["username"],
                "isAdmin": bool(result.get("isAdmin")),
            }
            if sid:
                sessions.pop(sid, None)
            new_sid = secrets.token_urlsafe(32)
            sessions[new_sid] = {
                "expires": wall_now + SESSION_TTL,
                "auth": auth,
                "jwt": result.get("token", ""),
                "user": user_info,
            }
            _save_sessions()
            resp = web.json_response(dict(user_info, soulseek=slsk_allowed(user_info, slsk_config())))
            _set_session_cookie(resp, new_sid)
            return resp

        if not sess:
            raise web.HTTPUnauthorized()
        if name == "me":
            async with client.get(
                ND + "/api/keepalive/keepalive",
                headers={"X-ND-Authorization": f"Bearer {sess.get('jwt', '')}"},
                allow_redirects=False,
            ) as r:
                if r.status == 401:
                    sessions.pop(sid, None)
                    _save_sessions()
                    raise web.HTTPUnauthorized()
                if r.status == 200:
                    _update_jwt(sess, r.headers)
            sess["expires"] = wall_now + SESSION_TTL
            _save_sessions()
            resp = web.json_response(dict(sess["user"], soulseek=slsk_allowed(sess["user"], slsk_config())))
            _set_session_cookie(resp, sid)
            return resp
        if name not in ALL_METHODS:
            raise web.HTTPNotFound()

        data = await req.json() if writing and req.can_read_body else ({} if writing else req.query)
        params = _build_params(sess["auth"], ALL_METHODS[name], data)
        binary = name in ("stream", "download", "getCoverArt")
        headers = {}
        if name in ("stream", "download") and "Range" in req.headers:
            headers["Range"] = req.headers["Range"]

        async with client.get(
            ND + "/rest/" + name,
            params=params,
            headers=headers,
            allow_redirects=False,
        ) as r:
            ctype = (r.content_type or "").lower()
            if not binary or ctype == "application/json":
                payload = (await r.json(content_type=None))["subsonic-response"]
                if payload.get("status") != "ok":
                    err_code = payload.get("error", {}).get("code")
                    if err_code == 40:
                        sessions.pop(sid, None)
                        _save_sessions()
                        raise web.HTTPUnauthorized()
                    err_msg = payload.get("error", {}).get("message", "Request failed")
                    return web.json_response({"error": err_msg, "code": err_code}, status=400)
                return web.json_response(payload)

            if name == "getCoverArt":
                valid_type = ctype.startswith("image/")
            else:
                valid_type = ctype.startswith("audio/") or ctype in (
                    "application/octet-stream",
                    "application/ogg",
                    "application/zip",
                    "application/x-zip-compressed",
                )
            if r.status not in (200, 206) or not valid_type:
                raise web.HTTPNotFound()

            out_headers = {}
            for k in (
                "Content-Type",
                "Content-Length",
                "Content-Range",
                "Accept-Ranges",
                "Content-Disposition",
            ):
                if k in r.headers:
                    out_headers[k] = r.headers[k]
            out = web.StreamResponse(status=r.status, headers=out_headers)
            await out.prepare(req)
            async for chunk in r.content.iter_chunked(65536):
                await out.write(chunk)
            return out
    except (KeyError, ValueError, TypeError):
        raise web.HTTPBadRequest()
    except (ClientError, TimeoutError):
        raise web.HTTPBadGateway()


async def native_api(req):
    if req.method not in ND_METHODS:
        raise web.HTTPMethodNotAllowed(req.method, sorted(ND_METHODS))
    writing = req.method in ("POST", "PUT", "DELETE")
    if writing:
        _check_csrf(req)

    sid, sess = _get_session(req)
    if not sess:
        raise web.HTTPUnauthorized()
    if not sess.get("jwt"):
        raise web.HTTPUnauthorized()

    raw_path = req.match_info.get("path", "").lstrip("/")
    if not raw_path or "\x00" in raw_path or "\\" in raw_path:
        raise web.HTTPBadRequest()
    segments = [s for s in raw_path.split("/") if s]
    if not segments or any(s in (".", "..") for s in segments):
        raise web.HTTPBadRequest()

    top = segments[0]
    if top in ND_ADMIN_RESOURCES:
        if not sess["user"]["isAdmin"]:
            raise web.HTTPForbidden()
    elif top not in ND_USER_RESOURCES:
        raise web.HTTPNotFound()

    url = f"{ND}/api/{'/'.join(segments)}"
    if req.rel_url.query_string:
        url += "?" + req.rel_url.query_string

    headers = {"X-ND-Authorization": f"Bearer {sess['jwt']}"}
    body = None
    if writing and req.can_read_body:
        body = await req.read()
        if body:
            headers["Content-Type"] = req.headers.get("Content-Type", "application/json")

    client = req.app["client"]
    try:
        async with client.request(
            req.method,
            url,
            data=body if body else None,
            headers=headers,
            allow_redirects=False,
        ) as r:
            _update_jwt(sess, r.headers)
            if r.status == 401:
                sessions.pop(sid, None)
                _save_sessions()
                raise web.HTTPUnauthorized()
            payload = await r.read()
            out_headers = {}
            for k in ("Content-Type", "X-Total-Count"):
                if k in r.headers:
                    out_headers[k] = r.headers[k]
            if r.status == 204 or not payload:
                return web.Response(status=r.status, headers=out_headers)
            return web.Response(status=r.status, body=payload, headers=out_headers)
    except (ClientError, TimeoutError):
        raise web.HTTPBadGateway()


@web.middleware
async def static_headers(req, handler):
    resp = await handler(req)
    if SERVE_STATIC and not req.path.startswith("/api/"):
        resp.headers.setdefault("Content-Security-Policy", STATIC_CSP)
        resp.headers.setdefault("Referrer-Policy", "no-referrer")
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        if req.path in ("/", "/index.html"):
            resp.headers.setdefault("Cache-Control", "no-cache, no-store, must-revalidate")
        elif req.path.endswith((".js", ".css")):
            resp.headers.setdefault("Cache-Control", "no-cache")
    elif req.path.startswith("/api/") or not SERVE_STATIC:
        resp.headers.setdefault("Cache-Control", "private, no-store")
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    return resp


UI_FILES = {
    "index.html": "text/html", "player.js": "text/javascript",
    "icons.js": "text/javascript", "style.css": "text/css",
    "icon.svg": "image/svg+xml", "soulseek.svg": "image/svg+xml",
    "lucide-license.txt": "text/plain",
}
UI_CACHE = (Path(SESSION_FILE).parent if SESSION_FILE else Path.home() / ".groovefold") / "ui.json"
UI_REPO = "p0lymatic/groovefold"


def bundled_version():
    import hashlib
    digest = hashlib.sha256()
    for name in UI_FILES:
        path = STATIC_DIR / name
        if path.is_file():
            digest.update(path.read_bytes())
    return digest.hexdigest()


def load_ui():
    try:
        bundle = json.loads(UI_CACHE.read_text())
        if bundle["base"] == bundled_version() and all(
            isinstance(bundle["files"][name], str) and bundle["files"][name] for name in UI_FILES
        ):
            return bundle["files"]
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {}


async def ui_asset(req):
    name = req.path[1:] or "index.html"
    files = req.app["ui"]["files"]
    if name in files:
        return web.Response(text=files[name], content_type=UI_FILES[name],
                            headers={"Cache-Control": "no-cache"})
    return web.FileResponse(STATIC_DIR / name)


async def github_archive(client):
    for attempt in range(3):
        try:
            return await fetch_archive(client)
        except (ClientError, TimeoutError):
            if attempt == 2:
                raise


async def fetch_archive(client):
    url = f"https://codeload.github.com/{UI_REPO}/zip/refs/heads/main"
    async with client.get(url, allow_redirects=False, timeout=ClientTimeout(total=12, sock_connect=4)) as response:
        if response.status != 200:
            raise ValueError(f"GitHub вернул HTTP {response.status}")
        data = bytearray()
        async for chunk in response.content.iter_chunked(65536):
            data.extend(chunk)
            if len(data) > 16_000_000:
                raise ValueError("Архив превышает 16 МБ")
        return data


def read_ui_archive(data):
    import re
    import zlib
    files = {}
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            sha = archive.comment.decode("ascii")
            if not re.fullmatch("[0-9a-f]{40}", sha):
                raise ValueError
            # Read only known assets in memory. Never extract paths from the archive.
            for name in UI_FILES:
                info = archive.getinfo(f"groovefold-main/public/{name}")
                if info.file_size > 2_000_000 or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    raise ValueError
                files[name] = archive.read(info).decode("utf-8")
                if not files[name].strip():
                    raise ValueError
    except (zipfile.BadZipFile, KeyError, RuntimeError, EOFError, zlib.error) as exc:
        raise ValueError from exc
    if not all(name in files["index.html"] for name in ("player.js", "icons.js", "style.css")):
        raise ValueError
    return sha, files


async def update_ui(req):
    import asyncio

    def failure(status, stage, reason):
        print(f"UI update HTTP {status}: {stage} — {reason}", flush=True)
        return web.json_response({"error": f"{stage} — {reason}"}, status=status)

    try:
        _check_csrf(req)
    except web.HTTPForbidden:
        return failure(403, "Проверка запроса", "Проверьте Origin, PLAYER_ORIGIN и заголовок X-Player")
    _, session = _get_session(req)
    if not session:
        return failure(401, "Авторизация", "Войдите снова")
    if not session["user"]["isAdmin"]:
        return failure(403, "Доступ", "Нужны права администратора")
    ui = req.app["ui"]
    if ui["lock"].locked():
        return web.json_response({"error": "Обновление уже идёт"}, status=409)
    async with ui["lock"]:
        client = req.app["client"]
        try:
            data = await github_archive(client)
        except TimeoutError:
            return failure(424, "Загрузка с codeload.github.com", "Тайм-аут после 3 попыток. Проверьте DNS и исходящий HTTPS")
        except ClientError as exc:
            detail = getattr(getattr(exc, "os_error", None), "strerror", "")
            return failure(424, "Загрузка с codeload.github.com", f"{type(exc).__name__} {detail}".strip())
        except ValueError as exc:
            return failure(424, "Загрузка архива", str(exc))
        try:
            sha, files = await asyncio.to_thread(read_ui_archive, data)
        except ValueError:
            return failure(424, "Проверка архива", "Повреждён ZIP, отсутствует ревизия или обязательные файлы UI")
        try:
            UI_CACHE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=UI_CACHE.parent, delete=False) as tmp:
                try:
                    tmp.write(json.dumps({"base": bundled_version(), "files": files}).encode())
                    tmp.close()
                    os.replace(tmp.name, UI_CACHE)
                finally:
                    Path(tmp.name).unlink(missing_ok=True)
        except OSError as exc:
            return failure(500, "Запись ui.json", f"Ошибка {exc.errno}: {exc.strerror}")
        ui["files"] = files
        return web.json_response({"revision": sha})


SLSK_FILE = (Path(SESSION_FILE).parent if SESSION_FILE else Path.home() / ".groovefold") / "slskd.json"


def slsk_config():
    try:
        return json.loads(SLSK_FILE.read_text())
    except FileNotFoundError:
        return {}


def slsk_allowed(user, cfg):
    return user["isAdmin"] or bool(cfg.get("enabled") and user["id"] and user["id"] in cfg["users"])


def slsk_error(message, status=400):
    return web.json_response({"error": message}, status=status)


async def slsk_call(req, cfg, path, body=None, *, discard=False):
    async with req.app["client"].request(
        "GET" if body is None else "POST", cfg["url"] + "/api/v0/" + path,
        headers={"X-API-Key": cfg["key"]}, json=body, allow_redirects=False,
        timeout=ClientTimeout(total=12),
    ) as response:
        if response.status in (401, 403):
            raise web.HTTPBadGateway(text=json.dumps({"error": "Проверьте ключ API и его права"}), content_type="application/json")
        if not 200 <= response.status < 300:
            raise ClientError()
        if not discard:
            return await response.json()


def slsk_audio(item):
    return not item.get("isLocked") and Path(item["filename"]).suffix.lower() in {
        ".mp3", ".flac", ".wav", ".aac", ".ogg", ".opus", ".m4a", ".alac", ".aiff", ".ape", ".wv"
    }


async def soulseek(req):
    _check_csrf(req)
    sid, session = _get_session(req)
    if not session:
        raise web.HTTPUnauthorized()
    user = session["user"]
    cfg = slsk_config()
    op = req.match_info["op"]
    try:
        data = await req.json()
        if not isinstance(data, dict):
            raise web.HTTPBadRequest()
        if op in ("config", "save", "test"):
            if not user["isAdmin"]:
                raise web.HTTPForbidden()
            if op == "config":
                return web.json_response({k: v for k, v in cfg.items() if k != "key"})
            url = str(data.get("url", "")).strip().rstrip("/")
            parsed = urlsplit(url)
            key = data.get("key") or (cfg.get("key") if url == cfg.get("url") else "")
            users = data.get("users", [])
            if not isinstance(users, list) or not all(isinstance(u, str) and u for u in users):
                raise web.HTTPBadRequest()
            candidate = dict(url=url, key=key, users=users, enabled=data.get("enabled") is True)
            if candidate["enabled"] or op == "test" or url:
                if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.query or parsed.fragment:
                    return slsk_error("Укажите адрес slskd с http:// или https://")
                if not isinstance(key, str) or not key or not key.isprintable():
                    return slsk_error("Введите ключ API для этого адреса")
                if candidate["enabled"] or op == "test":
                    if not isinstance(await slsk_call(req, candidate, "searches"), list):
                        return slsk_error("Проверьте адрес slskd")
            if op == "save":
                SLSK_FILE.parent.mkdir(parents=True, exist_ok=True)
                with tempfile.NamedTemporaryFile(mode="w", dir=SLSK_FILE.parent, delete=False) as f:
                    json.dump(candidate, f)
                os.replace(f.name, SLSK_FILE)
            return web.json_response({})

        if not slsk_allowed(user, cfg):
            return slsk_error("Нет доступа к Soulseek", 403)
        if not cfg.get("enabled"):
            return slsk_error("Подключите slskd в разделе «Админ → Soulseek»")
        searches = req.app["slsk_searches"]
        jobs = req.app["slsk_jobs"]
        owner = (cfg["url"], user["id"] or user["username"])
        if op == "search":
            query = str(data.get("query", "")).strip()
            if not 2 <= len(query) <= 200:
                return slsk_error("Введите от 2 до 200 символов")
            search_id = str(uuid.uuid4())
            searches[sid] = (search_id, owner, {}, {})
            for old in list(searches):
                if old not in sessions:
                    del searches[old]
            await slsk_call(req, cfg, "searches", dict(id=search_id, searchText=query,
                fileLimit=500, responseLimit=100, searchTimeout=15000, filterResponses=True,
                maximumPeerQueueLength=1000000, minimumPeerUploadSpeed=0, minimumResponseFileCount=1))
            return web.json_response({"id": search_id})
        if op == "queue":
            mine = jobs.get(owner, [])
            rows = []
            if mine:
                for peer in await slsk_call(req, cfg, "transfers/downloads"):
                    for directory in peer.get("directories", []):
                        for item in directory["files"]:
                            if (peer["username"], item["filename"]) in mine:
                                rows.append({k: item.get(k) for k in ("filename", "state", "percentComplete")})
            return web.json_response(rows)
        current = searches.get(sid)
        if not current or current[:2] != (data.get("id"), owner):
            return slsk_error("Повторите поиск")
        search_id, _, files, album = current
        if op == "results":
            result = await slsk_call(req, cfg, f"searches/{search_id}?includeResponses=true")
            for peer in result.get("responses") or []:
                name = peer["username"]
                if not name or name in (".", "..") or "/" in name or "\\" in name:
                    continue
                for item in peer.get("files") or []:
                    path = item["filename"]
                    if slsk_audio(item) and len(files) < 500:
                        meta = {k: item.get(k) for k in ("size", "bitRate", "bitDepth", "sampleRate", "length")}
                        files[name, path] = dict(peer=name, filename=path, **meta)
            return web.json_response(dict(done=result["isComplete"], files=list(files.values())))
        peer, path = data.get("peer"), data.get("filename")
        if (peer, path) not in files:
            raise web.HTTPForbidden()
        if op == "folder":
            directory, sep, _ = path.rpartition("\\")
            if not directory or ".." in directory.split(sep):
                return slsk_error("Папка недоступна")
            folders = await slsk_call(req, cfg, "users/" + quote(peer, safe="") + "/directory",
                                      {"directory": directory})
            tracks = {}
            for folder in folders:
                if folder["name"].rstrip(sep) != directory:
                    continue
                for item in folder["files"]:
                    name = item["filename"].split(sep)[-1]
                    if slsk_audio(item) and "/" not in name:
                        tracks[directory + sep + name] = item["size"]
            if not tracks or len(tracks) > 500:
                return slsk_error("Папка пуста или содержит больше 500 треков")
            album.clear()
            album.update(peer=peer, path=path, tracks=tracks, token=secrets.token_hex(16))
            return web.json_response(album)
        if op == "download":
            tracks = {path: files[peer, path]["size"]}
            if "token" in data:
                if not album or (peer, path, data["token"]) != (album["peer"], album["path"], album["token"]):
                    return slsk_error("Откройте папку заново")
                tracks = album["tracks"]
            await slsk_call(req, cfg, "transfers/downloads/" + quote(peer, safe=""),
                            [dict(filename=k, size=v) for k, v in tracks.items()], discard=True)
            jobs[owner] = (jobs.get(owner, []) + [(peer, k) for k in tracks])[-500:]
            return web.json_response({})
        raise web.HTTPNotFound()
    except (ClientError, TimeoutError, ValueError, KeyError, TypeError, AttributeError):
        return slsk_error("Нет ответа от slskd. Проверьте адрес и подключение", 502)


MUSIC_ROOT = os.getenv("MUSIC_ROOT", "")
TAG_FIELDS = ("title", "artist", "album", "albumartist", "genre", "date", "tracknumber")
TAG_FORMATS = {".mp3", ".flac", ".ogg", ".opus", ".m4a"}


def music_enabled():
    return os.path.isabs(MUSIC_ROOT) and os.path.realpath(MUSIC_ROOT) != "/"


def manage_music(op, data):
    import shutil
    import stat
    import mutagen
    from contextlib import ExitStack

    path = data.get("path", "")
    if not isinstance(path, str) or "\0" in path:
        raise ValueError
    parts = path.split("/") if path else []
    if any(p in ("", ".", "..") for p in parts) or (not parts and op != "list"):
        raise ValueError

    # Pin each directory while walking, even if another process replaces a name.
    with ExitStack() as stack:
        def directory(name, parent=None):
            fd = os.open(name, os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            stack.callback(os.close, fd)
            return fd

        parent = directory(MUSIC_ROOT)
        for part in (parts if op == "list" else parts[:-1]):
            parent = directory(part, parent)
        if op == "list":
            entries = []
            with os.scandir(parent) as files:
                for item in files:
                    folder = item.is_dir(follow_symlinks=False)
                    if folder or item.is_file(follow_symlinks=False):
                        entries.append(dict(name=item.name, folder=folder,
                                            editable=not folder and Path(item.name).suffix.lower() in TAG_FORMATS))
            return dict(entries=sorted(entries, key=lambda e: (not e["folder"], e["name"].casefold())))

        name = parts[-1]
        info = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if op == "delete":
            if stat.S_ISDIR(info.st_mode) and data.get("folder") is True:
                shutil.rmtree(name, dir_fd=parent)
            elif stat.S_ISREG(info.st_mode) and data.get("folder") is False:
                os.unlink(name, dir_fd=parent)
            else:
                raise ValueError
            return {}

        if (op not in ("tags", "save") or not stat.S_ISREG(info.st_mode)
                or Path(name).suffix.lower() not in TAG_FORMATS):
            raise ValueError
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        source = stack.enter_context(os.fdopen(fd, "rb"))
        version = f"{info.st_ino}-{info.st_mtime_ns}-{info.st_size}"
        audio = mutagen.File(source, easy=True)
        if audio is None:
            raise ValueError
        if op == "tags":
            return dict(version=version, tags={k: "; ".join(audio.get(k, [])) for k in TAG_FIELDS})
        changes = data.get("tags")
        if data.get("version") != version:
            raise web.HTTPConflict(text='{"error":"Файл изменился. Откройте его заново."}', content_type="application/json")
        if not isinstance(changes, dict) or not changes:
            raise ValueError
        for key, value in changes.items():
            if key not in TAG_FIELDS or not isinstance(value, str) or len(value) > 1024:
                raise ValueError
            if value.strip():
                audio[key] = value.strip()
            elif key in audio:
                del audio[key]

        # Save a sibling copy so a failed write leaves the original intact.
        tmp = ".groovefold-" + secrets.token_hex(16)
        out = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600, dir_fd=parent)
        try:
            with os.fdopen(out, "w+b") as target:
                source.seek(0)
                shutil.copyfileobj(source, target)
                target.seek(0)
                audio.save(target)
                os.fchmod(out, info.st_mode & 0o777)
            os.replace(tmp, name, src_dir_fd=parent, dst_dir_fd=parent)
        except Exception:
            os.unlink(tmp, dir_fd=parent)
            raise
        return {}


async def music_files(req):
    import asyncio
    import mutagen

    _check_csrf(req)
    _, session = _get_session(req)
    if not session:
        raise web.HTTPUnauthorized()
    if not session["user"]["isAdmin"]:
        raise web.HTTPForbidden()
    if not music_enabled():
        return web.json_response({"error": "Задайте MUSIC_ROOT и подключите каталог музыки"}, status=403)
    try:
        data = await req.json()
        if not isinstance(data, dict):
            raise ValueError
        async with req.app["music_lock"]:
            result = await asyncio.to_thread(manage_music, req.match_info["op"], data)
        return web.json_response(result)
    except (ValueError, KeyError, OSError, mutagen.MutagenError):
        return web.json_response({"error": "Проверьте путь, формат файла и права доступа"}, status=400)


def create_app():
    import asyncio
    app = web.Application(client_max_size=131072, middlewares=[static_headers])
    app["music_lock"] = asyncio.Lock()
    app.router.add_post(("/api" if SERVE_STATIC else "") + "/music/{op}", music_files)
    app.cleanup_ctx.append(lifecycle)
    app["slsk_searches"] = {}
    app["slsk_jobs"] = {}
    app.router.add_post(("/api" if SERVE_STATIC else "") + "/soulseek/{op}", soulseek)
    app.router.add_get("/healthz", healthz)

    if SERVE_STATIC:
        app.router.add_get("/api/config", config_handler)
        app.router.add_route("*", "/api/nd/{path:.*}", native_api)
        app.router.add_route("*", "/api/{name}", subsonic_api)
        app["ui"] = {"files": load_ui(), "lock": asyncio.Lock()}
        app.router.add_post("/api/admin/ui", update_ui)
        app.router.add_get("/", ui_asset)
        for name in UI_FILES:
            app.router.add_get("/" + name, ui_asset)
        app.router.add_static("/", str(STATIC_DIR), show_index=False)
    else:
        app.router.add_get("/config", config_handler)
        app.router.add_route("*", "/nd/{path:.*}", native_api)
        app.router.add_route("*", "/{name}", subsonic_api)
    return app


app = create_app()

if __name__ == "__main__":
    if SOCKET:
        web.run_app(
            app,
            path=SOCKET,
            access_log=None,
            handler_cancellation=True,
        )
    else:
        web.run_app(
            app,
            host=HOST,
            port=PORT,
            access_log=None,
            handler_cancellation=True,
        )
