import asyncio
import os
import tempfile
import unittest
from pathlib import Path
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
from bot.app_settings import AppSettings
from bot.app_db import create_order, complete_order, create_or_get_user, create_session, save_user_subscription
from bot.server import create_app
from bot.renewal import remind_once, MOSCOW, renewal_stars


class RenewalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "renew.db"
        settings = AppSettings(app_stage="test", db_path=self.db, dist_dir=self.db.parent,
                               allow_demo_auth=True, allow_demo_payments=True)
        self.client = TestClient(create_app(dist_dir=self.db.parent, db_path=self.db, settings=settings))
        create_or_get_user(121, db_path=self.db)
        create_session(121, "month-test", db_path=self.db)
        self.headers = {"Authorization": "Bearer month-test"}
        env = patch.dict(os.environ, KETO_RENEWAL_STARS="", PAYMENT_MODE="disabled",
                         PAYMENTS_ENABLED="0", KETO_RENEWAL_REMINDERS="0")
        env.start()
        self.addCleanup(env.stop)

    def buy(self, sku):
        return self.client.post("/api/subscription/purchase", headers=self.headers,
                                json=dict(product_id=sku, provider="demo"))

    def confirm(self, order):
        r = self.client.post("/api/subscription/confirm-demo", headers=self.headers, json=order)
        self.assertEqual(r.status_code, 200, r.text)
        return datetime.fromisoformat(r.json()["expires_at"].replace("Z", "+00:00"))

    def test_renewal_is_manual_prior_purchase_required_and_days_preserved(self):
        self.assertEqual(self.buy("renew_month").status_code, 403)
        pending = self.buy("sub_month").json()
        self.assertEqual(self.buy("renew_month").status_code, 403)
        expiry = self.confirm(pending)
        sub = self.client.get("/api/subscription", headers=self.headers).json()
        self.assertFalse(sub["payments_enabled"])
        self.assertEqual([(p["id"],p["price_rub"]) for p in sub["available_products"]], [("renew_month",500)])
        order = self.buy("renew_month").json()
        self.assertTrue(order["demo_mode"])
        for _ in range(2):
            self.assertEqual(self.confirm(order), expiry + timedelta(days=30))

    def test_reminder_crosses_year_boundary_moscow_once_only_and_skips_renewed(self):
        bot = AsyncMock()
        def tick(day=31, hour=10):
            return asyncio.run(remind_once(bot, self.db, clock=lambda:datetime(2026,12,day,hour,tzinfo=MOSCOW)))
        def until(stamp):
            save_user_subscription(self.db, 121, tier="sub_month", status="active", expires_at=stamp)
        complete_order(self.db, create_order(self.db, 121, "sub_month", 990, "telegram_stars"))
        until("2026-12-31T21:15:00Z")
        self.assertFalse(tick())
        with patch.dict(os.environ, KETO_RENEWAL_REMINDERS="1", KETO_RENEWAL_STARS="123",
                        PAYMENTS_ENABLED="1", PAYMENT_MODE="enabled"):
            self.assertFalse(tick(30))
            self.assertFalse(tick(hour=9))
            self.assertTrue(tick())
            self.assertFalse(tick())
            until("2027-01-30T21:15:00Z")
            self.assertFalse(tick())
        bot.send_message.assert_awaited_once()
        self.assertIn("01.01 в 00:15",bot.send_message.call_args.kwargs["text"])

    def test_demo_or_bad_price_never_notifies(self):
        complete_order(self.db, create_order(self.db, 121, "sub_month", 990, "demo"))
        save_user_subscription(self.db, 121, tier="sub_month", status="active",
                               expires_at="2026-12-31T21:15:00Z")
        bot = AsyncMock()
        for value in ["0", "-2", "123", "4.7", "", "9999999"]:
            with patch.dict(os.environ, KETO_RENEWAL_REMINDERS="1", KETO_RENEWAL_STARS=value,
                            PAYMENTS_ENABLED="1", PAYMENT_MODE="enabled"):
                self.assertEqual(renewal_stars(),123 if value=="123" else None)
                self.assertFalse(asyncio.run(remind_once(bot,self.db,clock=lambda:datetime(2026,12,31,10,tzinfo=MOSCOW))))
        bot.send_message.assert_not_called()


    def test_early_extension_and_excluded_accounts_never_get_old_notice(self):
        bot = AsyncMock()
        fixed = datetime.now(timezone.utc).astimezone(MOSCOW).replace(hour=11,minute=0)
        def tick(excluded=()):
            return asyncio.run(remind_once(bot, self.db, excluded=excluded, clock=lambda:fixed))
        complete_order(self.db, create_order(self.db,121,"sub_month",990,"telegram_stars"))
        save_user_subscription(self.db,121,tier="sub_month", status="active",
                               expires_at=(fixed+timedelta(days=1)).isoformat())
        with patch.dict(os.environ, KETO_RENEWAL_REMINDERS="1", KETO_RENEWAL_STARS="123",
                        PAYMENTS_ENABLED="1", PAYMENT_MODE="enabled"):
            self.assertFalse(tick({121}))
            complete_order(self.db,create_order(self.db,121,"renew_month",500,"telegram_stars"))
            self.assertFalse(tick())
        bot.send_message.assert_not_called()

    def test_missing_price_cannot_issue_a_real_invoice(self):
        complete_order(self.db, create_order(self.db,121,"sub_month",990,"telegram_stars"))
        with patch.dict(os.environ,PAYMENTS_ENABLED="1",PAYMENT_MODE="enabled"):
            self.assertFalse(self.client.get("/api/subscription", headers=self.headers).json()["payments_enabled"])
            with patch("bot.server.create_star_invoice_link") as invoice:
                r = self.client.post("/api/subscription/purchase",headers=self.headers,
                                     json=dict(product_id="renew_month",provider="telegram_stars"))
                self.assertEqual(r.status_code,503)
                invoice.assert_not_called()
