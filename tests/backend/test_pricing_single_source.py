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

from bot import config, funnel, server
from bot.app_db import create_or_get_user, create_order, create_session
from bot.app_settings import AppSettings, set_settings
from bot.bot import paysupport_cmd, pre_checkout_handler, successful_payment_handler


class TestPricingSingleSourceOfTruth(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "pricing_ssot_test.db"
        self.settings = AppSettings(
            telegram_bot_token="123456789:AAGenuineFormatTokenForLiveUsageXYZ12345",
            telegram_webhook_secret_token="pricing_secret_token_999",
            db_path=self.db_path,
            dist_dir=Path(self.tmp_dir.name),
            app_stage="test",
            allow_demo_auth=True,
            allow_demo_payments=True,
        )
        set_settings(self.settings)
        self.app = server.create_app(
            dist_dir=Path(self.tmp_dir.name),
            db_path=self.db_path,
            settings=self.settings,
        )
        self.client = TestClient(self.app)
        self.user_id = 777555
        create_or_get_user(self.user_id, username="pricing_user", db_path=self.db_path)
        self.token = "tok_pricing_ssot_test_123"
        create_session(self.user_id, self.token, db_path=self.db_path)

    def tearDown(self):
        set_settings(None)
        self.tmp_dir.cleanup()

    def test_server_uses_config_product_stars_single_source(self):
        self.assertIs(server.PRODUCT_STARS, config.PRODUCT_STARS)
        for pid, prod in config.ALL_PRODUCTS.items():
            self.assertEqual(config.get_product_stars(pid), int(prod["stars"]))
        self.assertIsNone(config.get_product_stars("nonexistent_sku"))
        self.assertIsNone(config.get_product_stars(None))

    def test_subscription_api_serializes_price_rub_and_stars_from_config(self):
        resp = self.client.get(
            "/api/subscription",
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(resp.status_code, 200)
        products = resp.json()["available_products"]
        self.assertEqual(len(products), len(config.PRODUCTS))
        sub = products[0]
        expected = config.PRODUCTS["sub_month"]
        self.assertEqual(sub["id"], "sub_month")
        self.assertEqual(sub["price_rub"], expected["price"])
        self.assertEqual(sub["price_stars"], expected["stars"])
        self.assertEqual(sub["period_days"], expected["period_days"])

    def test_purchase_invoice_uses_product_stars_not_hardcoded_1000(self):
        with patch.dict(os.environ, {"PAYMENT_MODE": "enabled", "PAYMENTS_ENABLED": "1"}):
            with patch("bot.server.create_star_invoice_link", return_value="https://t.me/$mock_invoice") as mock_link:
                resp = self.client.post(
                    "/api/subscription/purchase",
                    headers={"Authorization": f"Bearer {self.token}"},
                    json={"product_id": "plateau_guide", "provider": "telegram_stars"},
                )
        self.assertEqual(resp.status_code, 200)
        mock_link.assert_called_once()
        self.assertEqual(
            mock_link.call_args.kwargs["stars_amount"],
            config.ALL_PRODUCTS["plateau_guide"]["stars"],
            "Stars invoice must use configured product stars (250), not hardcoded 1000",
        )

    async def test_unknown_product_in_order_fails_closed_on_pre_checkout_and_webhook(self):
        bad_order = create_order(
            user_id=self.user_id,
            product_id="ghost_product_999",
            amount_rub=100.0,
            provider="telegram_stars",
            db_path=self.db_path,
        )

        # 1. Bot polling pre-checkout must reject even if total_amount == 1000
        update = MagicMock()
        query = MagicMock()
        query.id = "pcq_unknown_sku"
        query.invoice_payload = bad_order
        query.currency = "XTR"
        query.total_amount = 1000
        query.from_user = MagicMock(id=self.user_id)
        query.answer = AsyncMock()
        update.pre_checkout_query = query

        await pre_checkout_handler(update, MagicMock(), db_path=self.db_path)
        query.answer.assert_awaited_once()
        self.assertFalse(query.answer.call_args.kwargs.get("ok"))

        # 2. Bot polling successful_payment must NOT complete unknown SKU
        msg = MagicMock()
        msg.from_user = MagicMock(id=self.user_id)
        msg.successful_payment = MagicMock(
            invoice_payload=bad_order,
            currency="XTR",
            total_amount=1000,
        )
        msg.reply_html = AsyncMock()
        upd2 = MagicMock(message=msg)
        await successful_payment_handler(upd2, MagicMock(), db_path=self.db_path)
        msg.reply_html.assert_not_awaited()

        # 3. HTTP webhook must reject unknown SKU with 400 even when payments are enabled
        with patch.dict(os.environ, {"PAYMENT_MODE": "enabled", "PAYMENTS_ENABLED": "1"}):
            webhook_resp = self.client.post(
                "/api/telegram/webhook",
                headers={"X-Telegram-Bot-Api-Secret-Token": "pricing_secret_token_999"},
                json={
                    "update_id": 9901,
                    "message": {
                        "message_id": 1,
                        "from": {"id": self.user_id},
                        "successful_payment": {
                            "currency": "XTR",
                            "total_amount": 1000,
                            "invoice_payload": bad_order,
                        },
                    },
                },
            )
        self.assertEqual(webhook_resp.status_code, 400)

    async def test_paysupport_reads_price_from_config(self):
        update = MagicMock()
        update.callback_query = None
        update.message = MagicMock()
        update.message.reply_html = AsyncMock()
        with patch.dict(config.PRODUCTS["sub_month"], {"price": 777, "period_days": 30}):
            await paysupport_cmd(update, MagicMock())
        sent_text = update.message.reply_html.call_args.args[0]
        self.assertIn("777 ₽", sent_text)

    def test_funnel_copy_has_no_stale_490_price_or_carnivore(self):
        welcome = funnel.get_welcome_text("Ольга")
        promo = funnel.get_plateau_promo_text()
        self.assertNotIn("490 ₽", promo)
        self.assertNotIn("карнивор", welcome.lower())
        self.assertNotIn("карнивор", promo.lower())


if __name__ == "__main__":
    unittest.main()
