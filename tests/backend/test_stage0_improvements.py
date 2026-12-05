import os
os.environ["KETO_LOAD_DOTENV"] = "0"

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

ROOT = Path(__file__).resolve().parent.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from bot.app_db import (
    create_or_get_user,
    create_session,
    delete_all_user_data,
    get_db_connection,
    get_funnel_summary,
    record_product_event,
    sanitize_source_tag,
)
from bot.app_settings import AppSettings, set_settings
from bot.bot import start_cmd
from bot.recipe_eligibility import is_recipe_allowed
from bot.server import create_app


class TestStage0QualityAndSafetyImprovements(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.root_tmp = Path(self.tmp_dir.name)
        self.db_path = self.root_tmp / "improvements_test.db"
        self.dist_dir = self.root_tmp / "dist"
        (self.dist_dir / "media" / "food-first").mkdir(parents=True, exist_ok=True)
        (self.dist_dir / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")
        (self.dist_dir / "media" / "food-first" / "sample.webp").write_bytes(b"RIFF1234WEBP" + b"x" * 1024)

        self.owner_id = 1084557944
        self.user_id = 555777
        self.settings = AppSettings(
            telegram_bot_token="123456789:AAGenuineFormatTokenForLiveUsageXYZ12345",
            db_path=self.db_path,
            dist_dir=self.dist_dir,
            app_stage="test",
            allow_demo_auth=True,
        )
        set_settings(self.settings)
        self.app = create_app(dist_dir=self.dist_dir, db_path=self.db_path, settings=self.settings)
        self.client = TestClient(self.app)

        create_or_get_user(self.owner_id, username="olga", db_path=self.db_path)
        create_or_get_user(self.user_id, username="pilot_tester", db_path=self.db_path)
        self.owner_token = "tok_owner_stage0_impr"
        self.user_token = "tok_user_stage0_impr"
        create_session(self.owner_id, self.owner_token, db_path=self.db_path)
        create_session(self.user_id, self.user_token, db_path=self.db_path)

    def tearDown(self):
        set_settings(None)
        self.tmp_dir.cleanup()

    def test_egg_allergy_blocks_mayonnaise_on_backend(self):
        k25 = {
            "id": "k25",
            "title": "Кето «Цезарь» с курицей и пармезаном",
            "mode": "keto",
            "ing": [
                ["Куриное филе обжаренное", "250 г"],
                ["Домашний кето-майонез", "2 ст. л."],
            ],
        }
        allowed, reason = is_recipe_allowed(k25, {"settings": {"restrictions": ["exclude_eggs"]}})
        self.assertFalse(allowed, "Mayonnaise must be blocked under exclude_eggs")
        self.assertIn("eggs", reason.lower())

    def test_media_images_have_cache_control_and_proxy_compression_configured(self):
        img_resp = self.client.get("/media/food-first/sample.webp")
        self.assertEqual(img_resp.status_code, 200)
        self.assertEqual(img_resp.headers.get("cache-control"), "public, max-age=604800")

        caddy_cfg = (ROOT / "deploy" / "Caddyfile").read_text(encoding="utf-8")
        self.assertIn("encode zstd gzip", caddy_cfg)

    def test_funnel_events_allowlist_admin_only_summary_and_152fz_cascade_delete(self):
        # 1. Source tag sanitization
        self.assertEqual(sanitize_source_tag("Post_Breakfast!@# 2026"), "post_breakfast2026")
        self.assertIsNone(sanitize_source_tag("!!!"))

        # 2. Allowlist enforced on POST /api/events
        bad = self.client.post(
            "/api/events",
            headers={"Authorization": f"Bearer {self.user_token}"},
            json={"event_name": "arbitrary_pii_dump"},
        )
        self.assertEqual(bad.status_code, 400)

        ok = self.client.post(
            "/api/events",
            headers={"Authorization": f"Bearer {self.user_token}"},
            json={"event_name": "paywall_opened", "source_tag": "post_keto_1"},
        )
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok.json()["ok"])

        record_product_event(self.user_id, "bot_start", source_tag="post_keto_1", db_path=self.db_path)

        # Simulate multi-day return for user_id
        with get_db_connection(self.db_path) as conn:
            conn.execute(
                "INSERT INTO product_events (user_id, event_name, source_tag, created_at) "
                "VALUES (?, 'session_opened', NULL, datetime('now', '-2 days'))",
                (self.user_id,),
            )

        # 3. Non-admin cannot view funnel summary
        forbidden = self.client.get(
            "/api/admin/funnel-summary",
            headers={"Authorization": f"Bearer {self.user_token}"},
        )
        self.assertEqual(forbidden.status_code, 403)

        # 4. Owner receives aggregate funnel & channel sources
        summary_resp = self.client.get(
            "/api/admin/funnel-summary?days=30",
            headers={"Authorization": f"Bearer {self.owner_token}"},
        )
        self.assertEqual(summary_resp.status_code, 200)
        body = summary_resp.json()
        self.assertEqual(body["events"]["paywall_opened"]["unique_users"], 1)
        self.assertEqual(body["events"]["bot_start"]["unique_users"], 1)
        self.assertEqual(body["returning_users"], 1)
        self.assertEqual(body["top_sources"][0]["source_tag"], "post_keto_1")

        # 5. Deleting user wipes their product_events via FK cascade (152-FZ compliance)
        delete_all_user_data(self.user_id, db_path=self.db_path)
        after = get_funnel_summary(days=30, db_path=self.db_path)
        self.assertEqual(after["events"], {})
        self.assertEqual(after["top_sources"], [])

    async def test_bot_start_records_channel_source_tag(self):
        update = MagicMock()
        update.effective_user = MagicMock(id=self.user_id, username="pilot_tester", first_name="Анна")
        rm_msg = MagicMock()
        rm_msg.delete = AsyncMock()
        update.message = MagicMock()
        update.message.reply_text = AsyncMock(return_value=rm_msg)
        update.callback_query = None

        context = MagicMock()
        context.args = ["channel_post_dec05"]
        context.user_data = {}

        with patch("bot.bot.get_or_create_user"), patch("bot.bot.send_single_menu", new=AsyncMock()):
            await start_cmd(update, context)

        summary = get_funnel_summary(days=7, db_path=self.db_path)
        self.assertEqual(summary["events"]["bot_start"]["unique_users"], 1)
        self.assertEqual(summary["top_sources"][0]["source_tag"], "channel_post_dec05")


if __name__ == "__main__":
    unittest.main()
