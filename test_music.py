import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import AioHTTPTestCase

import server


class MusicTest(AioHTTPTestCase):
    async def get_application(self):
        return server.create_app()

    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "music"
        self.root.mkdir()
        self.enterContext(patch.multiple(server, MUSIC_ROOT=str(self.root), sessions={},
                                         SESSION_FILE="", PLAYER_ORIGIN="http://player"))
        await super().asyncSetUp()
        for uid in ("admin", "listener"):
            server.sessions[uid] = dict(expires=time.time()+3600, user=dict(isAdmin=uid == "admin"))

    async def request_music(self, op, path, uid="admin", **extra):
        prefix = "/api" if server.SERVE_STATIC else ""
        return await self.client.post(f"{prefix}/music/{op}", json=dict(path=path, **extra),
                                      headers={"Origin": "http://player", "X-Player": "1"},
                                      cookies={server.COOKIE_NAME: uid})

    async def test_boundaries(self):
        (self.root / "link").symlink_to(self.root.parent)
        for op in ("list", "save", "tags", "delete"):
            self.assertEqual((await self.request_music(op, "", "listener")).status, 403)
        for path in ("", "..", "/tmp", "link", "link/music"):
            self.assertEqual((await self.request_music("delete", path, folder=True)).status, 400)
        self.assertTrue(self.root.is_dir())

    async def test_delete(self):
        album = self.root / "Альбом"
        album.mkdir()
        (album / "a.mp3").touch()
        (album / "b.mp3").touch()
        response = await self.request_music("list", album.name)
        self.assertEqual(len((await response.json())["entries"]), 2)
        self.assertEqual((await self.request_music("delete", "Альбом/a.mp3", folder=False)).status, 200)
        self.assertFalse((album / "a.mp3").exists())
        self.assertEqual((await self.request_music("delete", album.name, folder=True)).status, 200)
        self.assertFalse(album.exists())
