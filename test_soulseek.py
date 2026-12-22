import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase, TestServer

import server


class SoulseekTest(AioHTTPTestCase):
    async def get_application(self):
        return server.create_app()

    async def asyncSetUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(patch.multiple(server, SESSION_FILE="", PLAYER_ORIGIN="http://player",
                                        SLSK_FILE=Path(temp.name) / "slskd.json", sessions={}))
        await super().asyncSetUp()
        self.file = r"Music\Album\01.flac"
        self.sent = []
        app = web.Application()
        app.router.add_route("*", "/api/v0/{path:.*}", self.respond)
        self.upstream = TestServer(app)
        await self.upstream.start_server()
        self.addAsyncCleanup(self.upstream.close)
        for uid in ("admin", "listener", "other"):
            server.sessions[uid] = dict(expires=time.time()+3600, user=dict(
                id=uid, username=uid, isAdmin=uid == "admin"))
        self.config = dict(enabled=True, url=str(self.upstream.make_url("/")), key="secret", users=["listener"])

    async def respond(self, req):
        self.assertEqual(req.headers["X-API-Key"], "secret")
        path = req.match_info["path"]
        if path == "searches":
            if req.method == "POST":
                return web.json_response(await req.json())
            return web.json_response([])
        if path.startswith("searches/"):
            return web.json_response(dict(isComplete=True, responses=[dict(username="peer", files=[
                dict(filename=self.file, size=20, sampleRate=44100), dict(filename="file.exe", size=5)])]))
        if path == "users/peer/directory":
            return web.json_response([dict(name=r"Music\Album", files=[
                dict(filename=name, size=20) for name in ("01.flac", "02.flac", "cover.jpg")])])
        if path == "transfers/downloads/peer":
            self.sent = await req.json()
            return web.Response(status=201)
        raise web.HTTPNotFound()

    async def call(self, uid, op, status=200, **body):
        prefix = "/api" if server.SERVE_STATIC else ""
        response = await self.client.post(prefix + "/soulseek/" + op, json=body,
            headers={"Origin": "http://player", "X-Player": "1", "Cookie": f"{server.COOKIE_NAME}={uid}"})
        self.assertEqual(response.status, status, await response.text())
        if status == 200:
            return await response.json()

    async def test_access(self):
        await self.call("listener", "save", 403, **self.config)
        await self.call("admin", "save", **self.config)
        self.assertNotIn("key", await self.call("admin", "config"))
        await self.call("admin", "test", 400, url="http://other")
        await self.call("other", "search", 403, query="Album")
        await self.call("listener", "queue")
        await self.call("admin", "save", **dict(self.config, users=[], key=""))
        await self.call("listener", "queue", 403)

    async def test_album(self):
        await self.call("admin", "save", **self.config)
        search = await self.call("listener", "search", query="Album")
        results = await self.call("listener", "results", **search)
        self.assertEqual(len(results["files"]), 1)
        self.assertEqual(results["files"][0]["sampleRate"], 44100)
        await self.call("listener", "download", 403, **search, peer="peer", filename="file.exe")
        selection = dict(**search, peer="peer", filename=self.file)
        await self.call("listener", "download", **selection)
        self.assertEqual(len(self.sent), 1)
        album = await self.call("listener", "folder", **selection)
        await self.call("listener", "download", **selection, token=album["token"])
        self.assertEqual([x["filename"] for x in self.sent], [self.file, r"Music\Album\02.flac"])
