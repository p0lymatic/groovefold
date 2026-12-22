import io
import zipfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

import server


class UIUpdateTest(unittest.IsolatedAsyncioTestCase):
    async def test_retry(self):
        with patch.object(server, "fetch_archive", side_effect=[TimeoutError, b"zip"]) as fetch:
            self.assertEqual(await server.github_archive(None), b"zip")
            self.assertEqual(fetch.call_count, 2)

    async def test_publish(self):
        with tempfile.TemporaryDirectory() as directory, patch.multiple(
            server, SERVE_STATIC=True, UI_CACHE=Path(directory) / "ui.json",
            PLAYER_ORIGIN="https://player.test", SESSION_FILE=""
        ), patch.object(server, "_get_session") as auth, patch.object(server, "github_archive") as fetch:
            headers = {"X-Player": "1", "Origin": server.PLAYER_ORIGIN}
            async with TestClient(TestServer(server.create_app())) as client:
                url = "/api/admin/ui"
                auth.return_value = None, None
                self.assertEqual((await client.post(url, headers=headers)).status, 401)
                auth.return_value = None, {"user": {"isAdmin": False}}
                self.assertEqual((await client.post(url, headers=headers)).status, 403)
                auth.return_value = None, {"user": {"isAdmin": True}}
                self.assertEqual((await client.post(url)).status, 403)
                fetch.assert_not_called()
                data = io.BytesIO()
                with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as archive:
                    archive.comment = b"a" * 40
                    for name in server.UI_FILES:
                        body = "player.js icons.js style.css" if name == "index.html" else "updated"
                        archive.writestr("groovefold-main/public/" + name, body)
                fetch.return_value = data.getvalue()
                self.assertEqual((await client.post(url, headers=headers)).status, 200)
                self.assertEqual(server.load_ui()["player.js"], "updated")
                fetch.return_value = b"corrupt archive"
                response = await client.post(url, headers=headers)
                self.assertEqual(response.status, 424)
                self.assertIn("Проверка архива", (await response.json())["error"])
                fetch.side_effect = TimeoutError
                response = await client.post(url, headers=headers)
                self.assertIn("Тайм-аут", (await response.json())["error"])
                self.assertEqual(await (await client.get("/player.js")).text(), "updated")
                self.assertEqual((await client.get("/ui.json")).status, 404)
