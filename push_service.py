import os
import json
import base64
import sqlite3
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from pywebpush import webpush, WebPushException
from db_setup import get_system_config_db

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "printsafe_vault.db")
VAPID_FILE = os.path.join(BASE_DIR, ".vapid_keys.json")


def _get_vapid_claims():
    """Fetches the configured no-reply/SMTP email directly from the SQLite system_config table."""
    email = (
        get_system_config_db("smtp_user")
        or "admin@printsafe.cloud"
    ).strip()
    return {"sub": f"mailto:{email}"}


def get_or_create_vapid_keys():
    if os.path.exists(VAPID_FILE):
        try:
            with open(VAPID_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                pub = data.get("public_key", "")
                priv = data.get("private_key", "")
                if pub and "BEGIN PRIVATE KEY" in priv:
                    serialization.load_pem_private_key(priv.encode("utf-8"), password=None)
                    return data
        except Exception:
            pass

    private_key_obj = ec.generate_private_key(ec.SECP256R1())
    raw_pub = private_key_obj.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    pub_b64 = base64.urlsafe_b64encode(raw_pub).rstrip(b"=").decode("utf-8")
    priv_pem = private_key_obj.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")

    keys = {"public_key": pub_b64, "private_key": priv_pem}
    with open(VAPID_FILE, "w", encoding="utf-8") as f:
        json.dump(keys, f, indent=2)
    return keys


def init_push_db():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS push_subscriptions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            endpoint TEXT UNIQUE NOT NULL,
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            user_agent TEXT DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.commit()
    conn.close()


def save_user_push_subscription(user_id: str, sub_info: dict, user_agent: str = ""):
    init_push_db()
    endpoint = sub_info.get("endpoint", "").strip()
    keys = sub_info.get("keys") or {}
    p256dh = keys.get("p256dh", "").strip()
    auth = keys.get("auth", "").strip()
    if not (user_id and endpoint and p256dh and auth):
        return False

    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """
        INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET
            user_id = excluded.user_id,
            p256dh = excluded.p256dh,
            auth = excluded.auth,
            user_agent = excluded.user_agent
        """,
        (str(user_id), endpoint, p256dh, auth, user_agent[:200]),
    )
    conn.commit()
    conn.close()
    return True


def remove_user_push_subscription(endpoint: str):
    init_push_db()
    conn = sqlite3.connect(DB_PATH)
    conn.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))
    conn.commit()
    conn.close()


def send_push_to_user(user_id: str, title: str, body: str, url: str = "/", tag: str = "printsafe-alert"):
    """Sends a real-time Web Push notification and returns detailed delivery results."""
    init_push_db()
    keys = get_or_create_vapid_keys()
    claims = _get_vapid_claims()

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?",
        (str(user_id),),
    ).fetchall()
    conn.close()

    if not rows:
        print(f"[WEB PUSH] No subscriptions found in DB for user_id={user_id}")
        return {"sent": 0, "total": 0, "errors": ["No device subscribed for this user_id"]}

    payload = json.dumps({
        "title": title,
        "body": body,
        "url": url,
        "tag": tag,
        "icon": "/static/icons/icon-192.png",
        "badge": "/static/icons/icon-192.png",
    })

    sent_count = 0
    errors = []
    for row in rows:
        sub_obj = {
            "endpoint": row["endpoint"],
            "keys": {"p256dh": row["p256dh"], "auth": row["auth"]},
        }
        try:
            webpush(
                subscription_info=sub_obj,
                data=payload,
                vapid_private_key=keys["private_key"],
                vapid_claims=claims,
            )
            sent_count += 1
            print(f"[WEB PUSH] Delivered to {row['endpoint'][:45]}...")
        except WebPushException as ex:
            status_code = ex.response.status_code if ex.response is not None else "N/A"
            resp_text = ex.response.text if ex.response is not None else str(ex)
            err_msg = f"HTTP {status_code}: {resp_text}"
            print(f"[WEB PUSH HTTP ERROR] {err_msg}")
            errors.append(err_msg)
            if status_code in (404, 410):
                remove_user_push_subscription(row["endpoint"])
        except Exception as e:
            print(f"[WEB PUSH GENERAL ERROR] {e}")
            errors.append(str(e))

    return {"sent": sent_count, "total": len(rows), "errors": errors}


def send_push_to_all_users(title: str, body: str, url: str = "/", tag: str = "printsafe-broadcast"):
    """Sends a Web Push notification to all subscribed users (used when target_user_id == 'all')."""
    init_push_db()
    conn = sqlite3.connect(DB_PATH)
    rows = conn.execute("SELECT DISTINCT user_id FROM push_subscriptions").fetchall()
    conn.close()

    total_sent = 0
    for r in rows:
        res = send_push_to_user(r[0], title, body, url=url, tag=tag)
        total_sent += res.get("sent", 0) if isinstance(res, dict) else int(res or 0)
    return total_sent