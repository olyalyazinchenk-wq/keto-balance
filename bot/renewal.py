"""Manual next period. No invoice or outbound traffic without separate configuration."""
import os
from datetime import datetime, timedelta, timezone

from bot.app_db import get_db_connection

MOSCOW = timezone(timedelta(hours=3))
RENEWAL_ID = "renew_month"
RENEWAL_RUB = 500


def renewal_stars():
    raw = os.environ.get("KETO_RENEWAL_STARS", "")
    return int(raw) if raw.isascii() and raw.isdecimal() and 0 < len(raw) <= 5 and 0 < int(raw) <= 10000 else None


def renewal_product():
    return dict(id=RENEWAL_ID, price=RENEWAL_RUB, stars=renewal_stars() or 0, period="month",
                period_days=30, badge="Продление", title="Ещё 30 дней",
                description="Оставшиеся дни сохранятся. Продление только по вашему выбору, без автосписания.")


def eligible(db, uid, *, demo=False):
    # A granted pilot, a pending order or an archived guide is not a paid month.
    provider = 'demo' if demo else 'telegram_stars'
    with get_db_connection(db) as conn:
        return bool(conn.execute("""
            SELECT 1 FROM orders o JOIN subscriptions s ON s.user_id=o.user_id
            WHERE o.user_id=? AND o.status='completed' AND o.provider=?
              AND o.product_id IN ('sub_month','renew_month') AND s.tier='sub_month'
              AND s.status IN ('active','expired') AND s.expires_at IS NOT NULL LIMIT 1
        """, (uid, provider)).fetchone())


def enabled():
    return (os.getenv('KETO_RENEWAL_REMINDERS') == '1' and os.getenv('PAYMENTS_ENABLED') == '1'
            and os.getenv('PAYMENT_MODE') == 'enabled' and renewal_stars() is not None)


def _tomorrow(now):
    day = now.astimezone(MOSCOW).date() + timedelta(days=1)
    return day.isoformat()


def _claim(db, now, excluded):
    # Reserve before network I/O. A timeout must not turn into two messages.
    with get_db_connection(db) as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("""CREATE TABLE IF NOT EXISTS renewal_notices (
            user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            until_utc TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY(user_id,until_utc))""")
        rows = conn.execute("""
            SELECT s.user_id, datetime(s.expires_at) AS until_utc FROM subscriptions s
            WHERE s.tier='sub_month' AND s.status='active' AND s.user_id>0
              AND date(s.expires_at,'+3 hours')=?
              AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id=s.user_id AND o.provider='telegram_stars'
                          AND o.status='completed' AND o.product_id IN ('sub_month','renew_month'))
              AND NOT EXISTS (SELECT 1 FROM renewal_notices n WHERE n.user_id=s.user_id
                              AND n.until_utc=datetime(s.expires_at))
        """, (_tomorrow(now),))
        for uid, expiry in rows:
            if uid not in excluded:
                conn.execute("INSERT INTO renewal_notices VALUES (?,?,'reserved')", (uid, expiry))
                return uid, expiry
    return None


async def remind_once(bot, db, *, excluded=(), clock=lambda: datetime.now(MOSCOW)):
    now = clock().astimezone(MOSCOW)
    if not enabled() or not 10 <= now.hour < 20:
        return False
    claim = _claim(db, now, excluded)
    if not claim:
        return False
    uid, expiry = claim
    with get_db_connection(db) as conn:
        current = conn.execute("""SELECT 1 FROM subscriptions WHERE user_id=? AND tier='sub_month'
            AND status='active' AND datetime(expires_at)=?""", claim).fetchone()
    state = 'skipped'
    if current and enabled():
        until = datetime.fromisoformat(expiry).replace(tzinfo=timezone.utc).astimezone(MOSCOW)
        try:
            await bot.send_message(chat_id=uid, text=(
                f"Завтра, {until:%d.%m} в {until:%H:%M} МСК, закончится доступ к КетоБалансу. "
                f"Ещё 30 дней — {renewal_stars()} ⭐. Оставшиеся дни сохранятся. "
                "Для продления откройте приложение → Ещё → Продлить на 30 дней. "
                "Автоматического списания нет."))
            state = 'sent'
        except Exception:
            state = 'uncertain'
    with get_db_connection(db) as conn:
        conn.execute("UPDATE renewal_notices SET state=? WHERE user_id=? AND until_utc=?", (state, *claim))
    return True
