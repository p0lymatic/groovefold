import json
import os
import secrets
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit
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
            resp = web.json_response(user_info)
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
            resp = web.json_response(sess["user"])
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


async def index_handler(_req):
    return web.FileResponse(STATIC_DIR / "index.html")


def create_app():
    app = web.Application(client_max_size=131072, middlewares=[static_headers])
    app.cleanup_ctx.append(lifecycle)
    app.router.add_get("/healthz", healthz)

    if SERVE_STATIC:
        app.router.add_get("/api/config", config_handler)
        app.router.add_route("*", "/api/nd/{path:.*}", native_api)
        app.router.add_route("*", "/api/{name}", subsonic_api)
        app.router.add_get("/", index_handler)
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
