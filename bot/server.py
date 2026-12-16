"""
Кето Баланс — FastAPI сервер для статики Mini App и REST API (K2-Pilot).
"""
import hashlib
import json
import logging
import os
import secrets
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Optional

logger = logging.getLogger("KetoServer")

def answer_pre_checkout_query(
    bot_token: str,
    pre_checkout_query_id: str,
    ok: bool = True,
    error_message: Optional[str] = None,
) -> bool:
    stage = os.getenv("APP_STAGE", "pilot")
    if stage in ["staging", "home-pilot", "test"] or not bot_token or "test" in bot_token.lower():
        return True
    url = f"https://api.telegram.org/bot{bot_token}/answerPreCheckoutQuery"
    payload: Dict[str, Any] = {"pre_checkout_query_id": pre_checkout_query_id, "ok": ok}
    if not ok and error_message:
        payload["error_message"] = error_message
    try:
        import httpx
        resp = httpx.post(url, json=payload, timeout=8.0)
        return resp.status_code == 200
    except Exception as e:
        logger.warning(f"Failed to answer pre_checkout_query: {type(e).__name__}")
        return False

def create_star_invoice_link(
    bot_token: str,
    title: str,
    description: str,
    payload: str,
    stars_amount: int = 1000,
    app_stage: Optional[str] = None,
) -> Optional[str]:
    stage = app_stage or os.getenv("APP_STAGE", "pilot")
    if stage in ["staging", "home-pilot", "test"] or not bot_token or "test" in bot_token.lower():
        return f"https://t.me/$stars_invoice_mock_{payload}"
    url = f"https://api.telegram.org/bot{bot_token}/createInvoiceLink"
    data = {
        "title": title,
        "description": description,
        "payload": payload,
        "provider_token": "",  # Empty for Telegram Stars (XTR)
        "currency": "XTR",
        "prices": [{"label": title, "amount": stars_amount}],
    }
    try:
        import httpx
        resp = httpx.post(url, json=data, timeout=8.0)
        if resp.status_code == 200:
            result = resp.json().get("result")
            return result
    except Exception as e:
        logger.warning(f"Failed to create Stars invoice link: {type(e).__name__}")
    return None

from fastapi import FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
import uvicorn

from bot.config import PRODUCTS, ALL_PRODUCTS, PRODUCT_STARS, ADMIN_ID, get_product_stars, serialize_product
from bot.app_settings import AppSettings, get_settings
from bot.auth import parse_and_validate_init_data, AuthError, TokenExpiredError, InvalidSignatureError
from bot.app_models import (
    InitSessionPayload,
    SessionResponse,
    UserProfileModel,
    UserStateModel,
    ShoppingUpdatePayload,
    SupportTicketPayload,
    SupportTicketResponse,
    SupportDraftPayload,
    SupportReviewAction,
    SafetyCheckPayload,
    SafetyCheckResponse,
    SubscriptionReadV1,
    PurchaseInitPayloadV1,
    PurchaseInitResponseV1,
    PurchaseConfirmPayloadV1,
    PurchaseConfirmResponseV1,
    ConsentItemModel,
    UserConsentsPayload,
)
from bot.pilot_models import (
    PilotProfileV1,
    PilotUserReadV1,
    PilotUserWriteV1,
    PilotShoppingReadV1,
    PilotShoppingWriteV1,
    PilotSaveResultV1,
)
from bot.app_db import (
    init_db,
    get_db_connection,
    create_or_get_user,
    create_session,
    get_session_user,
    save_user_profile,
    get_user_profile,
    save_user_state,
    get_user_state,
    save_shopping_state,
    get_shopping_state,
    get_pilot_user,
    save_pilot_user,
    get_pilot_shopping,
    save_pilot_shopping,
    StaleRevisionError,
    create_support_ticket,
    get_support_tickets,
    export_all_user_data,
    delete_all_user_data,
    get_user_subscription,
    save_user_subscription,
    create_order,
    get_order,
    complete_order,
    record_user_consent,
    get_user_consents,
    get_admin_catalog_version,
    get_admin_recipes,
    get_admin_recipe,
    save_recipe_draft,
    publish_recipe_draft,
    get_catalog_snapshot,
    get_admin_status,
    RecipePublicationValidationError,
    record_product_event,
    get_funnel_summary,
)
from bot.safety import evaluate_contraindications
from bot import support_queue
from bot.catalog import (
    CatalogService,
    catalog_is_public,
    CatalogProvider,
    is_shopping_consistent_with_menu,
    is_menu_compatible_with_profile,
)

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DIST_DIR = Path(os.getenv("KETO_DIST_DIR", str(BASE_DIR / "dist"))).resolve()

def resolve_safe_path(dist_dir: Path, requested_path: str) -> Path:
    """Безопасное разрешение пути файла внутри dist_dir с защитой от traversal."""
    decoded = urllib.parse.unquote(requested_path)
    if ".." in decoded or "\\" in decoded or "\0" in decoded:
        raise HTTPException(status_code=403, detail="Access denied")

    rel_path = decoded.strip("/")
    try:
        resolved = (dist_dir / rel_path).resolve()
    except Exception:
        raise HTTPException(status_code=403, detail="Invalid path")

    try:
        if not resolved.is_relative_to(dist_dir):
            raise HTTPException(status_code=403, detail="Access denied")
    except (ValueError, AttributeError):
        raise HTTPException(status_code=403, detail="Access denied")

    return resolved

def _compute_backend_fingerprint() -> str:
    bot_dir = Path(__file__).resolve().parent
    hasher = hashlib.sha256()
    for py_file in sorted(bot_dir.glob("*.py")):
        try:
            hasher.update(py_file.name.encode("utf-8"))
            hasher.update(py_file.read_bytes())
        except Exception:
            pass
    return hasher.hexdigest()[:16]

def create_app(
    dist_dir: Path | str | None = None,
    db_path: Optional[Path] = None,
    settings: Optional[AppSettings] = None,
    catalog_provider: Optional[CatalogProvider] = None,
) -> FastAPI:
    active_settings = settings if settings is not None else get_settings()
    disable_docs = active_settings.is_staging
    app = FastAPI(
        title="Кето Баланс API & Mini App Server",
        docs_url=None if disable_docs else "/docs",
        redoc_url=None if disable_docs else "/redoc",
        openapi_url=None if disable_docs else "/openapi.json",
    )

    def _safe_record_event(user_id: int, event_name: str, source_tag: Optional[str] = None) -> None:
        try:
            record_product_event(user_id=user_id, event_name=event_name, source_tag=source_tag, db_path=active_db)
        except Exception:
            pass
    resolved_dist = Path(dist_dir).resolve() if dist_dir is not None else DEFAULT_DIST_DIR
    active_db = db_path if db_path is not None else active_settings.db_path
    catalog_service = CatalogService(dist_dir=resolved_dist, provider=catalog_provider, app_stage=active_settings.app_stage, db_path=db_path)
    startup_backend_fingerprint = _compute_backend_fingerprint()

    def extract_authenticated_user_id(
        auth_header: Optional[str] = None,
        x_user_id: Optional[int] = None,
        query_user_id: Optional[int] = None,
    ) -> int:
        """Извлекает и проверяет ID пользователя с защитой межпользовательской изоляции."""
        if not auth_header or not auth_header.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Authentication required: provide Bearer session token")

        token = auth_header.split(" ", 1)[1].strip()
        if not token:
            raise HTTPException(status_code=401, detail="Authentication required: provide Bearer session token")

        session_info = get_session_user(token, db_path=active_db)
        if not session_info:
            raise HTTPException(status_code=401, detail="Invalid or expired session token")

        session_user_id = session_info["user_id"]
        if not active_settings.can_open_session(session_user_id):
            raise HTTPException(status_code=403, detail="Access denied: user is not in owner allowlist")

        # Если заданы query_user_id или x_user_id, каждый из них обязан совпадать с session_user_id
        if query_user_id is not None and query_user_id != session_user_id:
            raise HTTPException(status_code=403, detail="Cross-user data access is forbidden")
        if x_user_id is not None and x_user_id != session_user_id:
            raise HTTPException(status_code=403, detail="Cross-user data access is forbidden")

        return session_user_id

    from bot.progress import register_progress_routes
    register_progress_routes(app, active_db, extract_authenticated_user_id)

    @app.get("/api/health")
    def health_check():
        return {"status": "ok", "app": "Кето Баланс", "version": "0.1.0"}

    @app.get("/api/version")
    def get_version():
        release_path = resolved_dist / "release.json"
        if not release_path.is_file():
            raise HTTPException(
                status_code=503,
                detail="Release version unavailable: release.json missing",
                headers={"Cache-Control": "no-store, no-cache, must-revalidate"}
            )
        try:
            with open(release_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            data["backendFingerprint"] = startup_backend_fingerprint
            data["version"] = data.get("version", "1.0.0")
            data["appStage"] = active_settings.app_stage
            cat_file = resolved_dist / "released-catalog.json"
            if cat_file.is_file():
                data["catalogHash"] = hashlib.sha256(cat_file.read_bytes()).hexdigest()[:16]
            else:
                data["catalogHash"] = data.get("catalogHash", "synthetic-catalog")
            return JSONResponse(
                content=data,
                headers={"Cache-Control": "no-store, no-cache, must-revalidate"}
            )
        except Exception:
            raise HTTPException(
                status_code=503,
                detail="Release version unavailable: release.json unreadable",
                headers={"Cache-Control": "no-store, no-cache, must-revalidate"}
            )

    @app.get("/api/products")
    def get_products():
        return PRODUCTS

    # --- TELEGRAM STARS PAYMENTS & WEBHOOK API ---

    @app.post("/api/telegram/webhook")
    @app.post("/api/payments/webhook")
    async def telegram_payments_webhook(request: Request):
        expected_secret = active_settings.telegram_webhook_secret_token or os.getenv("TELEGRAM_WEBHOOK_SECRET_TOKEN")
        if expected_secret or active_settings.app_stage in ("staging", "home-pilot", "production", "prod"):
            if not expected_secret:
                raise HTTPException(status_code=403, detail="Forbidden: Webhook secret token is not configured")
            token_header = request.headers.get("x-telegram-bot-api-secret-token")
            if not token_header or not secrets.compare_digest(token_header, expected_secret):
                raise HTTPException(status_code=403, detail="Forbidden: Invalid or missing webhook secret token")

        from bot.payments import is_payments_enabled
        if not is_payments_enabled():
            raise HTTPException(status_code=503, detail="Payments are disabled in P0")

        try:
            update = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON payload")

        bot_token = active_settings.telegram_bot_token or ""

        # 1. Pre-checkout query validation (must answer within 10s)
        if "pre_checkout_query" in update:
            pcq = update["pre_checkout_query"]
            pcq_id = pcq.get("id")
            order_id = pcq.get("invoice_payload")
            if not order_id:
                answer_pre_checkout_query(bot_token, pcq_id, ok=False, error_message="Отсутствует invoice_payload")
                return JSONResponse(status_code=400, content={"ok": False, "error": "Missing invoice_payload"})

            order = get_order(active_db, order_id)
            if not order:
                answer_pre_checkout_query(bot_token, pcq_id, ok=False, error_message="Заказ не найден")
                return JSONResponse(status_code=404, content={"ok": False, "error": "Order not found"})

            expected_stars = get_product_stars(order.get("product_id"))
            if expected_stars is None or pcq.get("currency") != "XTR" or pcq.get("total_amount") != expected_stars:
                answer_pre_checkout_query(bot_token, pcq_id, ok=False, error_message="Неверная сумма или валюта")
                return JSONResponse(status_code=400, content={"ok": False, "error": "Amount or currency mismatch"})

            pcq_user_id = pcq.get("from", {}).get("id")
            if not pcq_user_id or pcq_user_id != order.get("user_id"):
                answer_pre_checkout_query(bot_token, pcq_id, ok=False, error_message="Несовпадение пользователя заказа")
                return JSONResponse(status_code=403, content={"ok": False, "error": "User mismatch"})

            answer_pre_checkout_query(bot_token=bot_token, pre_checkout_query_id=pcq_id, ok=True)
            return {"ok": True}

        # 2. Successful payment handling
        msg = update.get("message") or {}
        succ = msg.get("successful_payment")
        if succ:
            order_id = succ.get("invoice_payload")
            if not order_id:
                raise HTTPException(status_code=400, detail="Missing invoice_payload")
            order = get_order(active_db, order_id)
            if not order:
                raise HTTPException(status_code=404, detail="Order not found")

            # Validate currency
            if succ.get("currency") != "XTR":
                raise HTTPException(status_code=400, detail="Invalid currency: expected XTR")

            # Validate total amount (Stars)
            expected_stars = get_product_stars(order.get("product_id"))
            if expected_stars is None or succ.get("total_amount") != expected_stars:
                raise HTTPException(status_code=400, detail="Payment amount mismatch")

            # Validate user identity
            sender_id = msg.get("from", {}).get("id")
            if not sender_id or sender_id != order.get("user_id"):
                raise HTTPException(status_code=403, detail="Payment user mismatch")

            # Idempotency check:
            # If order is already completed, return existing subscription data without extending the expiration date!
            if order.get("status") == "completed":
                sub = get_user_subscription(active_db, order["user_id"])
                return {"ok": True, "completed_order_id": order_id, "subscription": sub, "already_completed": True}

            completed = complete_order(db_path=active_db, order_id=order_id)
            return {"ok": True, "completed_order_id": order_id, "subscription": completed.get("subscription")}

        return {"ok": True, "ignored": True}

    # --- K2 AUTH & SESSION API ---

    @app.post("/api/auth/validate")
    def validate_auth(payload: InitSessionPayload):
        bot_token = active_settings.telegram_bot_token
        if not bot_token:
            raise HTTPException(status_code=503, detail="Telegram bot token not configured")

        if not payload.init_data:
            raise HTTPException(status_code=401, detail="Missing init_data")

        try:
            res = parse_and_validate_init_data(
                payload.init_data,
                bot_token=bot_token,
                max_age_seconds=active_settings.auth_max_age_seconds
            )
            user_obj = res.get("user_data")
            if not user_obj or not isinstance(user_obj, dict) or not user_obj.get("id"):
                raise HTTPException(status_code=401, detail="User payload missing or invalid")
            user_id = user_obj.get("id")
            if not active_settings.can_open_session(user_id):
                raise HTTPException(status_code=403, detail="Access denied: user is not in owner allowlist")
            return {"valid": True, "auth_date": res.get("auth_date"), "user_data": user_obj}
        except TokenExpiredError:
            raise HTTPException(status_code=401, detail="Session expired")
        except InvalidSignatureError:
            raise HTTPException(status_code=401, detail="Invalid signature")
        except AuthError:
            raise HTTPException(status_code=401, detail="Authentication error")

    @app.post("/api/session", response_model=SessionResponse)
    def create_user_session(payload: InitSessionPayload):
        bot_token = active_settings.telegram_bot_token
        if not bot_token:
            raise HTTPException(status_code=503, detail="Telegram bot token not configured")

        if not payload.init_data:
            raise HTTPException(status_code=401, detail="Missing init_data")

        try:
            res = parse_and_validate_init_data(
                payload.init_data,
                bot_token=bot_token,
                max_age_seconds=active_settings.auth_max_age_seconds
            )
            user_obj = res.get("user_data")
            if not user_obj or not isinstance(user_obj, dict):
                raise HTTPException(status_code=401, detail="Session creation failed: missing user payload")
            user_id = user_obj.get("id")
            if not isinstance(user_id, int) or user_id <= 0:
                raise HTTPException(status_code=401, detail="Session creation failed: invalid Telegram user ID")
            username = user_obj.get("username", "") or ""
            first_name = user_obj.get("first_name", "") or ""
        except TokenExpiredError:
            raise HTTPException(status_code=401, detail="Session creation failed: token expired")
        except InvalidSignatureError:
            raise HTTPException(status_code=401, detail="Session creation failed: invalid signature")
        except AuthError:
            raise HTTPException(status_code=401, detail="Session creation failed: authentication error")

        if not active_settings.can_open_session(user_id):
            raise HTTPException(status_code=403, detail="Access denied: user is not in owner allowlist")

        create_or_get_user(user_id, username=username, first_name=first_name, db_path=active_db)
        token = secrets.token_hex(24)
        session_ttl = (
            active_settings.session_max_lifetime_seconds
            if active_settings.session_max_lifetime_seconds is not None
            else active_settings.auth_max_age_seconds
        )
        create_session(user_id, token, expires_in_seconds=session_ttl, db_path=active_db)
        _safe_record_event(user_id, "session_opened")
        return SessionResponse(session_token=token, user_id=user_id, username=username, first_name=first_name)

    if active_settings.allow_demo_auth and active_settings.app_stage == "test":
        @app.get("/api/demo-session", response_model=SessionResponse)
        def create_demo_session(
            demo_user: int = Query(1084557944),
            premium: Optional[int] = Query(None),
        ):
            if not active_settings.can_open_session(demo_user):
                raise HTTPException(status_code=403, detail="Access denied: user is not in owner allowlist")
            username = "demo_owner"
            first_name = "Ольга"
            create_or_get_user(demo_user, username=username, first_name=first_name, db_path=active_db)
            if premium is not None:
                if premium == 1:
                    save_user_subscription(
                        active_db,
                        demo_user,
                        tier="sub_month",
                        status="active",
                        expires_at=(datetime.now(timezone.utc) + timedelta(days=30)).isoformat().replace("+00:00", "Z"),
                    )
                else:
                    save_user_subscription(
                        active_db,
                        demo_user,
                        tier="free",
                        status="none",
                        expires_at=None,
                    )
            token = secrets.token_hex(24)
            session_ttl = (
                active_settings.session_max_lifetime_seconds
                if active_settings.session_max_lifetime_seconds is not None
                else active_settings.auth_max_age_seconds
            )
            create_session(demo_user, token, expires_in_seconds=session_ttl, db_path=active_db)
            return SessionResponse(session_token=token, user_id=demo_user, username=username, first_name=first_name)

    @app.get("/api/session")
    def get_current_session(authorization: Optional[str] = Header(None)):
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Missing or invalid Bearer token")
        token = authorization.split(" ", 1)[1].strip()
        user = get_session_user(token, db_path=active_db)
        if not user:
            raise HTTPException(status_code=401, detail="Session expired or invalid")
        if not active_settings.can_open_session(user["user_id"]):
            raise HTTPException(status_code=403, detail="Access denied: user is not in owner allowlist")
        return user

    # --- SUBSCRIPTION & MONETIZATION API ---

    from bot.renewal import RENEWAL_ID, eligible as renewal_eligible, renewal_product, renewal_stars

    def offer_renewal(uid, demo=False):
        return (not active_settings.is_pilot_invitee(uid)
                and uid not in (active_settings.owner_allowlist or ())
                and renewal_eligible(active_db, uid, demo=demo))

    @app.get("/api/subscription", response_model=SubscriptionReadV1)
    def get_user_subscription_endpoint(
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        from bot.payments import is_payments_enabled
        payments_enabled = is_payments_enabled()

        is_owner = active_settings.is_owner_mode and target_uid in (active_settings.owner_allowlist or ())
        if is_owner or active_settings.is_pilot_invitee(target_uid):
            return SubscriptionReadV1(
                is_premium=True,
                tier="owner" if is_owner else "pilot",
                status="active",
                expires_at=None,
                available_products=[],
                user_id=target_uid,
                payments_enabled=payments_enabled,
            )
        sub = get_user_subscription(active_db, target_uid)
        is_premium = False
        tier = None
        status = "none"
        expires_at = None

        if sub:
            tier = sub.get("tier")
            status = sub.get("status", "none")
            expires_at = sub.get("expires_at")
            if status == "active":
                if expires_at:
                    try:
                        exp_dt = datetime.fromisoformat(str(expires_at).replace("Z", "+00:00"))
                        if exp_dt.tzinfo is None:
                            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                        if datetime.now(timezone.utc) > exp_dt:
                            status = "expired"
                            save_user_subscription(
                                active_db,
                                target_uid,
                                tier=tier or "free",
                                status="expired",
                                expires_at=expires_at,
                            )
                    except Exception:
                        # Corrupt or unparseable expiration date must never grant premium
                        status = "expired"
                else:
                    # Missing expiry is never proof of a valid time-limited entitlement.
                    status = "expired"
                if status == "active" and tier not in (None, "free"):
                    is_premium = True

        renewing = offer_renewal(target_uid) or (active_settings.app_stage == 'test' and offer_renewal(target_uid, demo=True))
        if renewing and not renewal_stars():
            payments_enabled = False
        available_catalog = {RENEWAL_ID: renewal_product()} if renewing else PRODUCTS
        available_products = [serialize_product(p) for p in available_catalog.values()]

        return SubscriptionReadV1(
            is_premium=is_premium,
            tier=tier,
            status=status,
            expires_at=expires_at,
            available_products=available_products,
            user_id=target_uid,
            payments_enabled=payments_enabled,
        )

    @app.post("/api/subscription/purchase", response_model=PurchaseInitResponseV1)
    def purchase_subscription_endpoint(
        payload: PurchaseInitPayloadV1,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        available_catalog = (
            PRODUCTS
            if (active_settings.is_production or active_settings.app_stage in ("production", "staging"))
            else ALL_PRODUCTS
        )
        synthetic = (active_settings.app_stage == 'test' and payload.provider == 'demo')
        if payload.product_id == RENEWAL_ID:
            if not offer_renewal(target_uid, demo=synthetic):
                raise HTTPException(status_code=403, detail="Renewal requires a paid monthly subscription")
            if not synthetic and (not renewal_stars() or payload.provider != 'telegram_stars'):
                raise HTTPException(status_code=503, detail="Renewal pricing unavailable")
            available_catalog = {RENEWAL_ID: renewal_product()}
        elif payload.product_id == 'sub_month' and offer_renewal(target_uid, demo=synthetic):
            raise HTTPException(status_code=409, detail="Refresh subscription terms before renewing")
        if payload.product_id not in available_catalog:
            raise HTTPException(status_code=400, detail=f"Unknown product '{payload.product_id}'")

        from bot.payments import is_payments_enabled
        is_demo_req = (payload.provider == "demo" or not payload.provider) and not (active_settings.is_production or active_settings.app_stage in ("production", "staging"))
        if not is_payments_enabled() and not is_demo_req:
            raise HTTPException(status_code=503, detail="Payments are disabled")

        prod = available_catalog[payload.product_id]
        order_id = create_order(
            db_path=active_db,
            user_id=target_uid,
            product_id=payload.product_id,
            amount_rub=float(prod["price"]),
            provider='demo' if is_demo_req else 'telegram_stars',
        )
        demo_mode = (
            (payload.provider == "demo" or not payload.provider)
            and not (active_settings.is_production or active_settings.app_stage in ("production", "staging"))
        )
        payment_url = None
        if not demo_mode and active_settings.telegram_bot_token:
            stars_amount = get_product_stars(payload.product_id)
            if stars_amount is None:
                raise HTTPException(status_code=400, detail=f"Stars pricing is not configured for '{payload.product_id}'")
            payment_url = create_star_invoice_link(
                bot_token=active_settings.telegram_bot_token,
                title=f"Кето Баланс: {prod['title']}",
                description=prod.get("description", "Подписка на 1 месяц"),
                payload=order_id,
                stars_amount=stars_amount,
                app_stage=active_settings.app_stage,
            )
        return PurchaseInitResponseV1(
            order_id=order_id,
            status="pending",
            payment_url=payment_url,
            demo_mode=demo_mode,
        )

    @app.post("/api/subscription/confirm-demo", response_model=PurchaseConfirmResponseV1)
    def confirm_demo_subscription_endpoint(
        payload: PurchaseConfirmPayloadV1,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        # Strict boundary: demo payment confirmation is completely disabled in production and staging
        if (
            active_settings.is_production
            or active_settings.app_stage in ("production", "staging")
            or not (active_settings.allow_demo_auth and active_settings.app_stage == "test")
        ):
            raise HTTPException(
                status_code=403,
                detail="Demo subscription confirmation is disabled in production and staging environments",
            )

        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        order = get_order(active_db, payload.order_id)
        if not order:
            raise HTTPException(status_code=404, detail="Order not found")
        if order["user_id"] != target_uid:
            raise HTTPException(status_code=403, detail="Cross-user order confirmation forbidden")
        if order.get("provider") != "demo":
            raise HTTPException(status_code=403, detail="Only demo orders can be confirmed via demo endpoint")

        completed_order = complete_order(active_db, payload.order_id)
        sub = completed_order.get("subscription") or get_user_subscription(active_db, target_uid)

        available_catalog = (
            PRODUCTS
            if (active_settings.is_production or active_settings.app_stage in ("production", "staging"))
            else ALL_PRODUCTS
        )
        available_products = [serialize_product(p) for p in available_catalog.values()]

        if active_settings.app_stage == 'test' and offer_renewal(target_uid, demo=True):
            available_products = [serialize_product(renewal_product())]
        is_prem = False
        if sub and sub.get("status") == "active":
            exp_raw = sub.get("expires_at")
            if exp_raw:
                try:
                    if isinstance(exp_raw, (int, float)):
                        exp_dt = datetime.fromtimestamp(exp_raw, tz=timezone.utc)
                    else:
                        exp_dt = datetime.fromisoformat(str(exp_raw).replace("Z", "+00:00"))
                    if exp_dt.tzinfo is None:
                        exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                    if datetime.now(timezone.utc) > exp_dt:
                        sub["status"] = "expired"
                    elif sub.get("tier") not in (None, "free"):
                        is_prem = True
                except Exception:
                    sub["status"] = "expired"
            else:
                if not (active_settings.is_production or active_settings.app_stage in ("production", "staging")):
                    if sub.get("tier") not in (None, "free"):
                        is_prem = True
        sub_read = SubscriptionReadV1(
            is_premium=is_prem,
            tier=sub.get("tier") if sub else None,
            status=sub.get("status", "active") if sub else "active",
            expires_at=sub.get("expires_at") if sub else None,
            available_products=available_products,
            user_id=target_uid,
        )
        return PurchaseConfirmResponseV1(
            success=True,
            subscription=sub_read,
            is_premium=sub_read.is_premium,
            tier=sub_read.tier,
            status=sub_read.status,
            expires_at=sub_read.expires_at,
        )

    def paid_access(target_uid):
        if not target_uid:
            return False
        if active_settings.is_owner_mode and active_settings.owner_allowlist and target_uid in active_settings.owner_allowlist:
            return True
        if active_settings.is_pilot_invitee(target_uid):
            return True
        sub = get_user_subscription(active_db, target_uid)
        if not sub or sub.get('status') != 'active' or sub.get('tier') in (None, 'free'):
            return False
        try:
            expires = datetime.fromisoformat(str(sub.get('expires_at', '')).replace('Z', '+00:00'))
            if expires.tzinfo is None:
                expires = expires.replace(tzinfo=timezone.utc)
            return expires > datetime.now(timezone.utc)
        except (ValueError, TypeError):
            return False

    def preview_recipe_ids(data, uid=None):
        # Keep the existing five-slot preview, without relying on breakfast-first file order.
        eligible = [r['id'] for r in data.get('recipes', []) if r.get('mode') == 'keto']
        # Keep the two existing staples. Other monthly catalogs keep their own
        # first five unless the entire dinner selection is admitted.
        featured = ['k1', 'k2', 'k8', 'k9', 'k28']
        if not set(featured).issubset(eligible):
            return eligible[:5]
        # Prior accounts retain their original five alongside the dinner cards.
        # Set the actual UTC cutover at installation. Registration time is server-owned.
        if uid:
            cutover = os.environ.get("KETO_PREVIEW_SWITCH_UTC", "2026-12-13 21:00:00")
            with get_db_connection(active_db) as conn:
                existing = conn.execute(
                    "SELECT 1 FROM users WHERE user_id=? AND datetime(created_at)<datetime(?)",
                    (uid, cutover),
                ).fetchone()
            if existing:
                return list(dict.fromkeys(featured + [i for i in eligible if i in ('k3', 'k4', 'k5')]))
        return featured

    # Owner-only historical review can run on an unbundled archive. In a deployed
    # bundle this filter also applies to the owner and any admin snapshots.
    release_bundle = (resolved_dist / "release.json").is_file()

    def catalog_for_access(data, target_uid, is_owner):
        # Decide before first paint. Never inherit a presentation flag from an archive.
        data = dict(data)
        data.pop("default_design", None)
        if is_owner and active_settings.app_stage == "staging" and active_settings.access_mode == "owner":
            data["default_design"] = "garnet"
        if is_owner and not release_bundle:
            return {**data, 'access':'full'}
        # Old snapshots can contain inactive modes. Never send those cards to WebViews.
        cards = [r for r in data.get('recipes', []) if r.get('mode') == 'keto']
        allowed_ids = {r['id'] for r in cards}
        data = {**data, 'recipes': cards, **{
            name: [rid for rid in data.get(name, []) if rid in allowed_ids]
            for name in ('released_ids', 'public_released_ids', 'owner_review_ids') if name in data
        }}
        if is_owner or paid_access(target_uid):
            return {**data, 'access': 'full'}
        preview_ids = preview_recipe_ids(data, target_uid)
        allowed = set(preview_ids)
        if target_uid:
            old_menu = (get_pilot_user(target_uid, db_path=active_db).get('state') or {}).get('menu') or {}
            if old_menu.get('catalog_id') == data.get('catalog_id'):
                for day in old_menu.get('days') or []:
                    allowed.update((day.get('slots') or {}).values())
        return {**data, 'released_ids': [i for i in data.get('released_ids', []) if i in allowed],
                'recipes': [r for r in data.get('recipes', []) if r.get('id') in allowed],
                'preview_released_ids': preview_ids, 'access': 'preview'}

    # --- K2 USER PROFILE & STATE API ---

    @app.get("/api/user", response_model=PilotUserReadV1)
    def get_user_data(
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        is_owner = bool(active_settings.owner_allowlist and target_uid in active_settings.owner_allowlist)
        user_data = get_pilot_user(target_uid, db_path=active_db)
        state = user_data.get("state")
        if state and isinstance(state, dict):
            menu = state.get("menu")
            if menu and isinstance(menu, dict):
                cat_id = menu.get("catalog_id")
                admitted_recipes = catalog_service.get_released_recipes(catalog_id=cat_id, is_owner=is_owner)
                admitted_ids = {r.get("id") for r in admitted_recipes if r.get("id")}
                has_revoked = False
                days = menu.get("days") or []
                menu_recipe_ids = set()
                for day in days:
                    slots = day.get("slots") or {}
                    for slot_key, r_id in slots.items():
                        if r_id:
                            menu_recipe_ids.add(r_id)
                        if r_id not in admitted_ids:
                            has_revoked = True
                            break
                    if has_revoked:
                        break
                if has_revoked:
                    state["shopping_stale"] = True
                else:
                    shopping_data = get_pilot_shopping(target_uid, db_path=active_db)
                    has_shopping_record = bool(shopping_data.get("revision", 0) > 0)
                    if has_shopping_record:
                        shopping_items = shopping_data.get("items") or []
                        is_consistent = is_shopping_consistent_with_menu(
                            menu, state.get("shopping_batches", 1), shopping_items, catalog_service, is_owner=is_owner
                        )
                        state["shopping_stale"] = not is_consistent
        return user_data

    @app.put("/api/user", response_model=PilotSaveResultV1)
    def update_user_data(
        payload: PilotUserWriteV1,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        if payload.state and payload.state.menu:
            existing_user = get_pilot_user(target_uid, db_path=active_db)
            existing_state = existing_user.get('state') or {}
            old_menu = existing_state.get('menu') or {}
            new_menu = payload.state.menu.model_dump()
            menu_keys = ('mode', 'numDays', 'meals', 'portion', 'days', 'catalog_id', 'month')
            changed = any(new_menu.get(key) != old_menu.get(key) for key in menu_keys)
            if changed and new_menu.get('mode') != 'keto':
                raise HTTPException(status_code=400, detail='В текущей версии можно составлять и менять только кето-меню. Прежний рацион сохранён; откройте настройки питания для нового меню.')
            if changed and not paid_access(target_uid):
                public_cat = catalog_service.get_catalog_data(is_owner=False)
                preview_ids = set(preview_recipe_ids(public_cat, target_uid))
                selected_ids = {rid for day in new_menu.get('days', []) for rid in (day.get('slots') or {}).values()}
                if new_menu.get('numDays') != 1 or new_menu.get('meals') != 2 or not selected_ids.issubset(preview_ids):
                    raise HTTPException(status_code=403, detail='Для нового месячного меню и замен требуется действующий доступ. Сохранённое меню остаётся доступным.')
            # 1. Resolve effective profile (from payload or existing DB record)
            effective_profile = payload.profile
            if effective_profile is None or (hasattr(effective_profile, "settings") and effective_profile.settings is None):
                existing_user = get_pilot_user(target_uid, db_path=active_db)
                if existing_user and existing_user.get("profile"):
                    effective_profile = existing_user["profile"]

            is_owner = bool(active_settings.owner_allowlist and target_uid in active_settings.owner_allowlist)
            # 2. Check menu compatibility with profile restrictions and admitted catalog
            old_profile = existing_user.get('profile') or {}
            legacy_plan = bool(old_menu) and (
                old_menu.get('mode') != 'keto' or
                (old_profile.get('settings') or {}).get('approach') != 'keto'
            )
            stored_profile = PilotProfileV1.model_validate(old_profile).model_dump()
            incoming_profile = payload.profile.model_dump() if payload.profile is not None else None
            stored_profile['contraindications'] = stored_profile.get('contraindications') or []
            if incoming_profile is not None:
                incoming_profile['contraindications'] = incoming_profile.get('contraindications') or []
            same_profile = incoming_profile == stored_profile
            # Read/checkmark updates of a historical plan do not constitute new admission.
            # A changed menu or profile still undergoes every restriction/catalog check.
            if not (legacy_plan and not changed and same_profile):
                compatible, reason = is_menu_compatible_with_profile(
                    payload.state.menu,
                    effective_profile,
                    catalog_service,
                    is_owner=is_owner,
                    enforce_standard_keto=changed,
                )
                if not compatible:
                    raise HTTPException(status_code=400, detail=reason)

            shopping_data = get_pilot_shopping(target_uid, db_path=active_db)
            has_shopping_record = bool(shopping_data.get("revision", 0) > 0)
            if has_shopping_record:
                shopping_items = shopping_data.get("items") or []
                is_consistent = is_shopping_consistent_with_menu(
                    payload.state.menu.model_dump(),
                    payload.state.shopping_batches,
                    shopping_items,
                    catalog_service,
                    is_owner=is_owner
                )
                payload.state.shopping_stale = not is_consistent
        try:
            save_result = save_pilot_user(target_uid, payload.model_dump(), db_path=active_db)
            if payload.state and payload.state.menu:
                _safe_record_event(target_uid, "menu_saved")
            return save_result
        except StaleRevisionError as e:
            raise HTTPException(status_code=409, detail=str(e))

    # --- K2 SHOPPING API ---

    @app.get("/api/shopping", response_model=PilotShoppingReadV1)
    def get_shopping(
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        return get_pilot_shopping(target_uid, db_path=active_db)

    @app.put("/api/shopping", response_model=PilotSaveResultV1)
    def update_shopping(
        payload: PilotShoppingWriteV1,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        try:
            return save_pilot_shopping(target_uid, payload.model_dump(), db_path=active_db)
        except StaleRevisionError as e:
            raise HTTPException(status_code=409, detail=str(e))

    # --- K2 CATALOG & RELEASE BOUNDARIES ---

    def catalog_user(authorization, x_user_id, user_id):
        try:
            target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        except HTTPException:
            if active_settings.is_owner_mode:
                raise
            return None
        if active_settings.is_owner_mode and not active_settings.owner_allowlist:
            raise HTTPException(status_code=403, detail="Owner allowlist is not configured")
        return target_uid

    @app.get("/api/catalogs")
    def get_catalogs(
        response: Response,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        response.headers["Cache-Control"] = "private, no-cache"
        response.headers["Vary"] = "Authorization, Cookie, X-User-Id"
        target_uid = catalog_user(authorization, x_user_id, user_id)
        is_owner = target_uid in (active_settings.owner_allowlist or ())
        return {"catalogs": catalog_service.list_catalogs(is_owner=is_owner)}

    @app.get("/api/catalog")
    def get_catalog(
        response: Response,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
        catalog_id: Optional[str] = Query(None),
    ):
        response.headers["Cache-Control"] = "private, no-cache"
        response.headers["Vary"] = "Authorization, Cookie, X-User-Id"
        target_uid = catalog_user(authorization, x_user_id, user_id)
        is_owner = target_uid in (active_settings.owner_allowlist or ())

        if catalog_id:
            if catalog_id.startswith("admin-catalog-v") and not is_owner:
                raise HTTPException(status_code=403, detail="Access denied: admin snapshot requires owner permissions")
            snap = catalog_service.get_catalog_data_for_version(catalog_id, is_owner=is_owner)
            if snap is None:
                raise HTTPException(status_code=404, detail=f"Catalog version '{catalog_id}' not found")
            if not is_owner and not catalog_is_public(snap):
                raise HTTPException(status_code=403, detail='Catalog is awaiting owner review')
            return catalog_for_access(snap, target_uid, is_owner)
        cat_data = catalog_service.get_catalog_data(is_owner=is_owner)
        if not is_owner and cat_data.get("catalog_id", "").startswith("admin-catalog-v"):
            raise HTTPException(status_code=403, detail="Access denied: admin snapshot requires owner permissions")
        return catalog_for_access(cat_data, target_uid, is_owner)

    @app.get("/api/catalog/{recipe_id}")
    @app.get("/api/recipes/{recipe_id}")
    def get_recipe(
        recipe_id: str,
        response: Response,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
        catalog_id: Optional[str] = Query(None),
    ):
        response.headers["Cache-Control"] = "private, no-cache"
        response.headers["Vary"] = "Authorization, Cookie, X-User-Id"
        target_uid = catalog_user(authorization, x_user_id, user_id)
        is_owner = target_uid in (active_settings.owner_allowlist or ())

        if catalog_id and catalog_id.startswith("admin-catalog-v") and not is_owner:
            raise HTTPException(status_code=403, detail="Access denied: admin snapshot requires owner permissions")

        recipe = catalog_service.get_recipe_by_id(recipe_id, catalog_id=catalog_id, is_owner=is_owner)
        if not recipe or ((release_bundle or not is_owner) and recipe.get('mode') != 'keto'):
            raise HTTPException(
                status_code=404,
                detail=f"Recipe '{recipe_id}' is not available or not released in stage '{active_settings.app_stage}'"
            )
        if not is_owner and not paid_access(target_uid):
            data = catalog_service.get_catalog_data_for_version(catalog_id, is_owner=False) if catalog_id else catalog_service.get_catalog_data(is_owner=False)
            accessible = catalog_for_access(data or {}, target_uid, False)
            if recipe_id not in accessible.get('released_ids', []):
                raise HTTPException(status_code=403, detail='Recipe is outside the introductory catalog')
        return recipe

    # --- K2 SUPPORT API ---

    @app.post("/api/support", response_model=SupportTicketResponse)
    def submit_support_ticket(
        payload: SupportTicketPayload,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        ticket_id = create_support_ticket(
            target_uid,
            topic=payload.topic,
            message=payload.message,
            contact=payload.contact,
            db_path=active_db,
            scope=support_queue.support_scope(payload.message, payload.topic),
        )
        return SupportTicketResponse(
            ticket_id=ticket_id,
            status="open",
            message="Support ticket submitted successfully. Our team will contact you soon."
        )

    # --- K2 SAFETY ROUTING API ---

    def support_owner(authorization):
        actor = extract_admin_user_id(authorization)
        if actor != ADMIN_ID:
            raise HTTPException(status_code=403, detail="Only Olga may review and send support replies")
        return actor

    def support_action(action, ticket_id, payload, authorization):
        actor = support_owner(authorization)
        try:
            kwargs = dict(ticket_id=ticket_id, expected_version=payload.expected_version,
                          recipient_id=payload.recipient_id, actor_id=actor, owner_id=ADMIN_ID, db_path=active_db)
            if isinstance(payload, SupportDraftPayload):
                kwargs["text"] = payload.text
            return action(**kwargs)
        except support_queue.SupportNotFoundError:
            raise HTTPException(status_code=404, detail="Обращение не найдено")
        except StaleRevisionError as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    @app.get("/api/admin/support")
    def owner_support_queue(authorization: Optional[str] = Header(None)):
        support_owner(authorization)
        return {"tickets": support_queue.list_tickets(active_db)}

    @app.get("/api/admin/support/{ticket_id}")
    def owner_support_ticket(ticket_id: int, authorization: Optional[str] = Header(None)):
        support_owner(authorization)
        try:
            return support_queue.get_ticket(ticket_id, active_db)
        except support_queue.SupportNotFoundError:
            raise HTTPException(status_code=404, detail="Обращение не найдено")

    @app.post("/api/admin/support/{ticket_id}/draft")
    def owner_support_draft(ticket_id: int, payload: SupportDraftPayload, authorization: Optional[str] = Header(None)):
        return support_action(support_queue.save_draft, ticket_id, payload, authorization)

    @app.post("/api/admin/support/{ticket_id}/send")
    def owner_support_send(ticket_id: int, payload: SupportReviewAction, authorization: Optional[str] = Header(None)):
        return support_action(support_queue.approve_reply, ticket_id, payload, authorization)

    @app.post("/api/admin/support/{ticket_id}/reject")
    def owner_support_reject(ticket_id: int, payload: SupportReviewAction, authorization: Optional[str] = Header(None)):
        return support_action(support_queue.reject_ticket, ticket_id, payload, authorization)

    @app.post("/api/safety/check", response_model=SafetyCheckResponse)
    def check_safety(payload: SafetyCheckPayload):
        safe, blocked, reason, detected = evaluate_contraindications(payload.contraindications)
        return SafetyCheckResponse(
            safe=safe,
            blocked=blocked,
            reason=reason,
            contraindications_detected=detected
        )

    # --- K2 DATA RIGHTS (GDPR) API ---

    @app.get("/api/user/data")
    def export_user_data(
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        exported = export_all_user_data(target_uid, db_path=active_db)
        if not exported.get("found"):
            raise HTTPException(status_code=404, detail=f"User {target_uid} not found")
        return exported

    @app.delete("/api/user/data")
    def delete_user(
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        deleted = delete_all_user_data(target_uid, db_path=active_db)
        return {"deleted": deleted, "user_id": target_uid}

    # --- USER CONSENTS (DATA GOVERNANCE) API ---

    @app.post("/api/user/consents")
    def post_user_consents(
        payload: UserConsentsPayload,
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        for item in payload.consents:
            record_user_consent(
                user_id=target_uid,
                consent_type=item.consent_type,
                version=item.version,
                granted=item.granted,
                source=item.source or "tma",
                db_path=active_db,
            )
        all_consents = get_user_consents(target_uid, db_path=active_db)
        return {"success": True, "recorded": len(payload.consents), "consents": all_consents}

    @app.get("/api/user/consents")
    def get_user_consents_endpoint(
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        all_consents = get_user_consents(target_uid, db_path=active_db)
        return {"user_id": target_uid, "consents": all_consents}

    # --- EDUCATIONAL GUIDES API ---

    @app.get("/api/owner/kitchen-review")
    def kitchen_review(response: Response, authorization: Optional[str] = Header(None)):
        uid = extract_authenticated_user_id(authorization, None, None)
        if (active_settings.app_stage not in ("staging", "test")
                or active_settings.access_mode != "owner"
                or uid not in (active_settings.owner_allowlist or ())):
            raise HTTPException(status_code=403, detail="Owner review only")
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Vary"] = "Authorization"
        path = Path(__file__).resolve().parent.parent / "output" / "kitchen-review.json"
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            if (not isinstance(payload, dict) or payload.get("revision") != "kitchen-20261216"
                    or not isinstance(payload.get("recipes"), list) or not payload["recipes"]
                    or not all(isinstance(r, dict) and r.get("editorial_status") == "candidate"
                               and str(r.get("id", "")).startswith("trial-") for r in payload["recipes"])):
                raise ValueError()
        except (OSError, ValueError):
            raise HTTPException(status_code=503, detail="Review unavailable") from None
        return payload

    @app.get("/api/education/guides")
    def get_educational_guides(response: Response, authorization: Optional[str] = Header(None)):
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Vary"] = "Authorization"
        guides_path = Path(__file__).resolve().parent.parent / "docs" / "content" / "educational-guides.json"
        if not guides_path.is_file():
            return {"guides": [], "count": 0}
        try:
            with open(guides_path, "r", encoding="utf-8") as f:
                guides = json.load(f)
            target_uid = None
            if authorization:
                target_uid = extract_authenticated_user_id(authorization, None, None)
            is_owner = bool(target_uid and active_settings.owner_allowlist and target_uid in active_settings.owner_allowlist)
            if not is_owner:
                guides = [g for g in guides if g.get('editorial_status') == 'approved']
                if not paid_access(target_uid):
                    guides = guides[:2]
            return {"guides": guides, "count": len(guides),
                    "editorial_notice": 'Материалы подготовлены к личной проверке Ольгой.' if is_owner and any(g.get('editorial_status') != 'approved' for g in guides) else None}
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to read educational guides: {e}")

    # --- CLOSED SERVER ADMIN API ---

    def extract_admin_user_id(authorization: Optional[str] = Header(None)) -> int:
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Authentication required: provide Bearer session token")

        token = authorization.split(" ", 1)[1].strip()
        if not token:
            raise HTTPException(status_code=401, detail="Authentication required: provide Bearer session token")

        session_info = get_session_user(token, db_path=active_db)
        if not session_info:
            raise HTTPException(status_code=401, detail="Invalid or expired session token")

        session_user_id = session_info["user_id"]

        allowed_admin_ids = {ADMIN_ID}
        if active_settings.owner_allowlist is not None:
            allowed_admin_ids.update(active_settings.owner_allowlist)

        if active_settings.is_pilot_invitee(session_user_id) and session_user_id not in (active_settings.owner_allowlist or ()):
            raise HTTPException(status_code=403, detail="Forbidden: admin access required")
        if session_user_id not in allowed_admin_ids:
            raise HTTPException(status_code=403, detail="Forbidden: admin access required")

        return session_user_id

    @app.get("/api/admin/recipes")
    def admin_list_recipes(authorization: Optional[str] = Header(None)):
        extract_admin_user_id(authorization)
        recipes = get_admin_recipes(db_path=active_db)
        cat_ver = get_admin_catalog_version(db_path=active_db)
        return {
            "catalog_version": cat_ver,
            "recipes": recipes,
            "total": len(recipes),
        }

    @app.post("/api/admin/recipes")
    async def admin_save_recipe_draft(request: Request, authorization: Optional[str] = Header(None)):
        extract_admin_user_id(authorization)
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON payload")

        recipe_id = body.get("recipe_id") or body.get("id")
        if not recipe_id or not str(recipe_id).strip():
            raise HTTPException(status_code=400, detail="recipe_id is required")

        recipe_id = str(recipe_id).strip()
        draft_data = body.get("recipe_data")
        if draft_data is None:
            draft_data = {k: v for k, v in body.items() if k not in ("recipe_id", "approval_marks")}
        if "id" not in draft_data:
            draft_data["id"] = recipe_id
        if "title" not in draft_data and "title" in body:
            draft_data["title"] = body["title"]

        approval_marks = body.get("approval_marks")
        result = save_recipe_draft(
            recipe_id=recipe_id,
            draft_data=draft_data,
            approval_marks=approval_marks,
            db_path=active_db,
        )
        return result

    @app.post("/api/admin/recipes/{recipe_id}/publish")
    def admin_publish_recipe(recipe_id: str, authorization: Optional[str] = Header(None)):
        admin_uid = extract_admin_user_id(authorization)
        try:
            result = publish_recipe_draft(recipe_id=recipe_id, admin_user_id=admin_uid, db_path=active_db)
            catalog_service.db_path = active_db
            catalog_service.invalidate_cache()
            return result
        except KeyError:
            raise HTTPException(status_code=404, detail=f"Recipe '{recipe_id}' not found")
        except RecipePublicationValidationError as e:
            raise HTTPException(status_code=422, detail=str(e))
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    @app.post("/api/events")
    def record_client_funnel_event(
        payload: Dict[str, Any],
        authorization: Optional[str] = Header(None),
        x_user_id: Optional[int] = Header(None),
        user_id: Optional[int] = Query(None),
    ):
        target_uid = extract_authenticated_user_id(authorization, x_user_id, user_id)
        event_name = payload.get("event_name") if isinstance(payload, dict) else None
        if not isinstance(event_name, str) or event_name not in ("paywall_opened", "guide_opened", "lifehacks_opened"):
            raise HTTPException(status_code=400, detail="Unsupported event_name")
        source_tag = payload.get("source_tag") if isinstance(payload, dict) else None
        recorded = record_product_event(
            user_id=target_uid,
            event_name=event_name,
            source_tag=source_tag if isinstance(source_tag, str) else None,
            db_path=active_db,
        )
        return {"ok": recorded}

    @app.get("/api/admin/funnel-summary")
    def admin_funnel_summary(
        days: int = Query(30, ge=1, le=365),
        authorization: Optional[str] = Header(None),
    ):
        extract_admin_user_id(authorization)
        return get_funnel_summary(days=days, db_path=active_db)

    @app.get("/api/admin/status")
    def admin_status(authorization: Optional[str] = Header(None)):
        extract_admin_user_id(authorization)
        status_info = get_admin_status(db_path=active_db)
        from bot.payments import is_payments_enabled
        status_info.update({
            "app_stage": active_settings.app_stage,
            "admin_id": ADMIN_ID,
            "payments_enabled": is_payments_enabled(),
            "server_time": datetime.now(timezone.utc).isoformat(),
        })
        return status_info

    # --- CATCH-ALL API ROUTES ---

    @app.api_route("/api", methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"])
    @app.api_route("/api/{api_path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"])
    def unknown_api(api_path: str = ""):
        path_str = f"/api/{api_path}".rstrip("/") if api_path else "/api"
        raise HTTPException(status_code=404, detail=f"Unknown API endpoint: {path_str}")

    # --- SPA AND ASSET SERVING ---

    @app.get("/{full_path:path}")
    async def serve_spa_or_asset(full_path: str):
        rel_path = urllib.parse.unquote(full_path).strip("/")
        if rel_path == "api" or rel_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")

        if active_settings.is_staging and (
            rel_path in ("docs", "redoc", "openapi.json")
            or rel_path.startswith("docs/")
            or rel_path.startswith("redoc/")
        ):
            raise HTTPException(status_code=404, detail="Not Found")

        resolved = resolve_safe_path(resolved_dist, full_path)

        # Strictly block direct static access to catalog JSON files even with traversal tricks (/., %2f., etc.)
        resolved_name = resolved.name.lower()
        rel_lower = rel_path.lower()
        if (
            resolved_name in ("released-catalog.json", "catalog.json")
            or (resolved_name.endswith(".json") and "catalog" in resolved_name)
            or "released-catalog.json" in rel_lower
            or "catalog.json" in rel_lower
        ):
            raise HTTPException(status_code=401, detail="Owner session required")

        if resolved.is_file():
            headers = {}
            if rel_path.startswith("assets/"):
                headers["Cache-Control"] = "public, max-age=31536000, immutable"
            elif rel_path.startswith("media/"):
                headers["Cache-Control"] = "public, max-age=604800"
            elif rel_path == "index.html" or rel_path == "":
                headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
            return FileResponse(resolved, headers=headers)

        target_name = Path(rel_path).name
        if rel_path == "assets" or rel_path.startswith("assets/") or Path(rel_path).suffix or (target_name and target_name.startswith(".")):
            raise HTTPException(status_code=404, detail="Asset not found")

        safe_index = resolve_safe_path(resolved_dist, "index.html")
        if resolved_dist.is_dir() and safe_index.is_file():
            return FileResponse(safe_index, headers={"Cache-Control": "no-store, no-cache, must-revalidate"})

        raise HTTPException(status_code=503, detail="Build missing: dist directory or index.html not found")

    return app

app = create_app()

def main():
    print("[INFO] Запуск веб-сервера Кето Баланс на http://127.0.0.1:8000")
    uvicorn.run(app, host="127.0.0.1", port=8000)

if __name__ == "__main__":
    main()
