import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from bot.app_db import create_session
from bot.app_settings import AppSettings
from bot.server import create_app


class KitchenReviewTest(unittest.TestCase):
    def test_private_review_requires_owner_session_and_closed_stage(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db = root / "test.db"
            dist = root / "dist"
            dist.mkdir()
            def client(stage, mode):
                settings = AppSettings(app_stage=stage, access_mode=mode,
                                       owner_allowlist=frozenset({42}), db_path=db, dist_dir=dist)
                return TestClient(create_app(settings=settings, db_path=db, dist_dir=dist))

            closed = client("staging", "owner")
            create_session(42, "kitchen-test-owner", db_path=db)
            create_session(43, "kitchen-test-reader", db_path=db)
            path = "/api/owner/kitchen-review"
            owner = {"Authorization": "Bearer kitchen-test-owner"}
            reader = {"Authorization": "Bearer kitchen-test-reader"}
            self.assertEqual(closed.get('/api/catalog', headers=owner).json().get('default_design'), 'garnet')
            self.assertNotIn('default_design', client("test","public").get('/api/catalog', headers=reader).json())
            self.assertIn(closed.get(path).status_code, (401,403))
            self.assertIn(closed.get(path,headers=reader).status_code, (401,403))
            self.assertEqual(client("test","public").get(path,headers=owner).status_code,403)
            data = {"revision":"kitchen-20261216","recipes":[{"id":"trial-test","editorial_status":"candidate"}]}
            with patch.object(Path, "read_text", return_value=json.dumps(data)):
                response = closed.get(path,headers=owner)
                self.assertEqual(response.json(),data)
                self.assertIn("no-store",response.headers["cache-control"])
            with patch.object(Path, "read_text", return_value="{}"):
                self.assertEqual(closed.get(path,headers=owner).status_code,503)
