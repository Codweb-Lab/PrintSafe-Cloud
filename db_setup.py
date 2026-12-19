import os
import sqlite3
import time
import uuid
import json
from dotenv import load_dotenv
from werkzeug.security import generate_password_hash

load_dotenv()
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
_raw_db = os.getenv('DATABASE_PATH', 'secure_vault.db')
DB_PATH = _raw_db if os.path.isabs(_raw_db) else os.path.join(BASE_DIR, _raw_db)
DEFAULT_SECRET = os.getenv('SECRET_PRINT_PASSWORD', 'admin123')


def get_db_connection():
    """Creates and returns a SQLite connection with Row factory and 30s busy timeout."""
    conn = sqlite3.connect(DB_PATH, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    return conn


def init_db():
    """Upgrades existing database tables and initializes Notifications, Feature Flags & SaaS Schema."""
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()

        # 1. Master System Config
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS system_config (
                key TEXT PRIMARY KEY,
                value TEXT
            )
        ''')
        cursor.execute("SELECT value FROM system_config WHERE key = 'master_password'")
        if not cursor.fetchone():
            cursor.execute(
                "INSERT INTO system_config (key, value) VALUES ('master_password', ?)",
                (generate_password_hash(DEFAULT_SECRET),)
            )

        # 2. Multi-Account Cloud Providers Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS cloud_accounts (
                account_id TEXT PRIMARY KEY,
                owner_id TEXT DEFAULT 'admin',
                provider TEXT,
                custom_name TEXT,
                email TEXT,
                access_token TEXT,
                refresh_token TEXT,
                expires_at REAL,
                is_enabled INTEGER DEFAULT 1,
                token_status TEXT DEFAULT 'valid',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        ''')
        cursor.execute("PRAGMA table_info(cloud_accounts)")
        ca_cols = [c[1] for c in cursor.fetchall()]
        for col_name, col_def in [('token_status', "TEXT DEFAULT 'valid'"), ('owner_id', "TEXT DEFAULT 'admin'")]:
            if col_name not in ca_cols:
                cursor.execute(f"ALTER TABLE cloud_accounts ADD COLUMN {col_name} {col_def}")

        # 3. Imported Cloud Folders & Files Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS imported_assets (
                cloud_id TEXT PRIMARY KEY,
                owner_id TEXT DEFAULT 'admin',
                name TEXT,
                type TEXT,
                children_data TEXT,
                session_id TEXT,
                provider TEXT DEFAULT 'google',
                account_id TEXT DEFAULT '',
                account_name TEXT DEFAULT 'Cloud Drive'
            )
        ''')
        cursor.execute("PRAGMA table_info(imported_assets)")
        ia_cols = [c[1] for c in cursor.fetchall()]
        for col, default_val in [
            ('provider', "'google'"),
            ('account_id', "''"),
            ('account_name', "'Cloud Drive'"),
            ('owner_id', "'admin'")
        ]:
            if col not in ia_cols:
                cursor.execute(f"ALTER TABLE imported_assets ADD COLUMN {col} TEXT DEFAULT {default_val}")

        # 4. QR Sessions & Remote Restrictions Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS secure_qr_vault (
                session_id TEXT PRIMARY KEY,
                owner_id TEXT DEFAULT 'admin',
                status TEXT,
                created_at REAL,
                device_info TEXT DEFAULT 'Desktop Browser',
                approved_by_device TEXT DEFAULT 'Mobile Device',
                is_restricted INTEGER DEFAULT 1,
                mask_folders INTEGER DEFAULT 0,
                disable_profile INTEGER DEFAULT 1,
                allow_print INTEGER DEFAULT 1,
                hide_quota INTEGER DEFAULT 1,
                mask_emails INTEGER DEFAULT 1,
                hide_dashboard INTEGER DEFAULT 1,
                hide_inactive_drives INTEGER DEFAULT 1,
                hide_social_sharing INTEGER DEFAULT 1
            )
        ''')
        cursor.execute("PRAGMA table_info(secure_qr_vault)")
        qr_cols = [c[1] for c in cursor.fetchall()]
        for col_name, col_def in [
            ("owner_id", "TEXT DEFAULT 'admin'"),
            ("device_info", "TEXT DEFAULT 'Desktop Browser'"),
            ("approved_by_device", "TEXT DEFAULT 'Mobile Device'"),
            ("is_restricted", "INTEGER DEFAULT 1"),
            ("mask_folders", "INTEGER DEFAULT 0"),
            ("disable_profile", "INTEGER DEFAULT 1"),
            ("allow_print", "INTEGER DEFAULT 1"),
            ("hide_quota", "INTEGER DEFAULT 1"),
            ("mask_emails", "INTEGER DEFAULT 1"),
            ("hide_dashboard", "INTEGER DEFAULT 1"),
            ("hide_inactive_drives", "INTEGER DEFAULT 1"),
            ("hide_social_sharing", "INTEGER DEFAULT 1")
        ]:
            if col_name not in qr_cols:
                cursor.execute(f"ALTER TABLE secure_qr_vault ADD COLUMN {col_name} {col_def}")

        # 5. "To Be Printed" Wishlist Queue Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS print_queue (
                item_path TEXT PRIMARY KEY,
                owner_id TEXT DEFAULT 'admin',
                name TEXT,
                file_type TEXT,
                size INTEGER DEFAULT 0,
                cloud_id TEXT DEFAULT '',
                account_id TEXT DEFAULT '',
                account_name TEXT DEFAULT 'Local Vault',
                provider TEXT DEFAULT 'local',
                added_at REAL
            )
        ''')
        cursor.execute("PRAGMA table_info(print_queue)")
        pq_cols = [c[1] for c in cursor.fetchall()]
        if 'owner_id' not in pq_cols:
            cursor.execute("ALTER TABLE print_queue ADD COLUMN owner_id TEXT DEFAULT 'admin'")

        # 6. Universal Real-Time Sync Events Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS vault_sync_events (
                event_id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_type TEXT,
                filename TEXT,
                folder_path TEXT,
                created_at REAL
            )
        ''')

        # 7. Upgraded Multi-User Accounts Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS users (
                user_id TEXT PRIMARY KEY,
                full_name TEXT DEFAULT '',
                email TEXT UNIQUE,
                phone TEXT DEFAULT '',
                bio TEXT DEFAULT '',
                password_hash TEXT,
                pin_hash TEXT DEFAULT '',
                totp_secret TEXT DEFAULT '',
                totp_enabled INTEGER DEFAULT 0,
                auth_provider TEXT DEFAULT 'local',
                role TEXT DEFAULT 'user',
                is_verified INTEGER DEFAULT 1,
                storage_quota_mb INTEGER DEFAULT 500,
                created_at REAL
            )
        ''')
        cursor.execute("PRAGMA table_info(users)")
        u_cols = [c[1] for c in cursor.fetchall()]
        for col_name, col_def in [
            ("phone", "TEXT DEFAULT ''"),
            ("bio", "TEXT DEFAULT ''"),
            ("pin_hash", "TEXT DEFAULT ''"),
            ("totp_secret", "TEXT DEFAULT ''"),
            ("totp_enabled", "INTEGER DEFAULT 0"),
            ("is_verified", "INTEGER DEFAULT 1"),
            ("storage_quota_mb", "INTEGER DEFAULT 500")
        ]:
            if col_name not in u_cols:
                cursor.execute(f"ALTER TABLE users ADD COLUMN {col_name} {col_def}")

        # 8. Email OTP Verification Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS email_otps (
                email TEXT PRIMARY KEY,
                otp_code TEXT,
                purpose TEXT DEFAULT 'register',
                expires_at REAL
            )
        ''')
        cursor.execute("PRAGMA table_info(email_otps)")
        otp_cols = [c[1] for c in cursor.fetchall()]
        if 'purpose' not in otp_cols:
            cursor.execute("ALTER TABLE email_otps ADD COLUMN purpose TEXT DEFAULT 'register'")

        # 9. Custom Hosting Storage Connections (SSH/SFTP & FTP)
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS remote_storages (
                storage_id TEXT PRIMARY KEY,
                owner_id TEXT,
                label TEXT,
                protocol TEXT DEFAULT 'sftp',
                host TEXT,
                port INTEGER DEFAULT 22,
                username TEXT,
                encrypted_secret TEXT,
                base_path TEXT DEFAULT '/',
                is_enabled INTEGER DEFAULT 1,
                created_at REAL
            )
        ''')

        # 10. Admin Feature Flags Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS feature_flags (
                feature_key TEXT PRIMARY KEY,
                feature_name TEXT,
                description TEXT,
                is_enabled INTEGER DEFAULT 1,
                updated_at REAL
            )
        ''')

        default_features = [
            ("user_registration", "New User Registration", "Allow new users to sign up via Email OTP.", 1),
            ("google_oauth_login", "Google OAuth Sign-In", "Allow users to sign in/up using Google OAuth 2.0.", 0),
            ("cloud_drive_mount", "Cloud Drive Mounting", "Allow users to connect Google Drive & OneDrive.", 1),
            ("hosting_sftp_ftp", "Hosting SFTP / FTP Storage", "Allow users to mount custom SSH/SFTP & FTP storage.", 1),
            ("qr_desktop_pairing", "QR Desktop Pairing", "Allow users to unlock desktop sessions via mobile QR.", 1),
            ("two_factor_auth", "Authenticator App 2FA", "Allow users to enable Google/Microsoft Authenticator 2FA.", 1),
            ("print_wishlist_queue", "To Be Printed Queue", "Allow users to queue documents for zero-trace printing.", 1)
        ]
        for f_key, f_name, f_desc, f_def in default_features:
            cursor.execute('''
                INSERT OR IGNORE INTO feature_flags (feature_key, feature_name, description, is_enabled, updated_at)
                VALUES (?, ?, ?, ?, ?)
            ''', (f_key, f_name, f_desc, f_def, time.time()))

        # 11. User Notification Center Table (with actionable deep-link url support)
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS notifications (
                notif_id INTEGER PRIMARY KEY AUTOINCREMENT,
                target_user_id TEXT DEFAULT 'all',
                title TEXT,
                message TEXT,
                category TEXT DEFAULT 'feature',
                action_url TEXT DEFAULT '/',
                is_read INTEGER DEFAULT 0,
                created_at REAL
            )
        ''')
        cursor.execute("PRAGMA table_info(notifications)")
        n_cols = [c[1] for c in cursor.fetchall()]
        if "action_url" not in n_cols:
            cursor.execute("ALTER TABLE notifications ADD COLUMN action_url TEXT DEFAULT '/'")

        # 12. User Friend Connections (Add People)
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS user_connections (
                conn_id TEXT PRIMARY KEY,
                sender_id TEXT,
                receiver_id TEXT,
                status TEXT DEFAULT 'pending',
                created_at REAL
            )
        ''')

        # 13. Vault Groups Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS vault_groups (
                group_id TEXT PRIMARY KEY,
                name TEXT,
                description TEXT DEFAULT '',
                created_by TEXT,
                created_at REAL
            )
        ''')

        # 14. Vault Group Members Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS vault_group_members (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                group_id TEXT,
                user_id TEXT,
                role TEXT DEFAULT 'member',
                joined_at REAL
            )
        ''')

        # 15. Live Shared Files & Folders Table
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS shared_vault_items (
                share_id TEXT PRIMARY KEY,
                owner_id TEXT,
                target_type TEXT,
                target_id TEXT,
                item_type TEXT,
                item_name TEXT,
                item_path TEXT DEFAULT '',
                file_type TEXT DEFAULT 'pdf',
                size INTEGER DEFAULT 0,
                provider TEXT DEFAULT 'google',
                cloud_id TEXT DEFAULT '',
                account_id TEXT DEFAULT '',
                account_name TEXT DEFAULT 'Shared Vault',
                storage_id TEXT DEFAULT '',
                remote_path TEXT DEFAULT '',
                cached_children TEXT DEFAULT '[]',
                allow_print INTEGER DEFAULT 1,
                created_at REAL
            )
        ''')
        cursor.execute("PRAGMA table_info(shared_vault_items)")
        sv_cols = [c[1] for c in cursor.fetchall()]
        if "cached_children" not in sv_cols:
            cursor.execute("ALTER TABLE shared_vault_items ADD COLUMN cached_children TEXT DEFAULT '[]'")

        conn.commit()
    except sqlite3.Error as e:
        print(f"[DB INIT ERROR]: {e}")
    finally:
        if conn:
            conn.close()


# ========================================================================
# ⚙️ SYSTEM CONFIG & ENCRYPTED SECRET HELPERS
# ========================================================================
def get_system_config_db(key, default=""):
    conn = None
    try:
        conn = get_db_connection()
        row = conn.execute("SELECT value FROM system_config WHERE key = ?", (key,)).fetchone()
        return row['value'] if row and row['value'] is not None else default
    except sqlite3.Error:
        return default
    finally:
        if conn:
            conn.close()


def set_system_config_db(key, value):
    conn = None
    try:
        conn = get_db_connection()
        conn.execute(
            "INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)",
            (key, str(value).strip() if value is not None else "")
        )
        conn.commit()
        return True
    except sqlite3.Error as e:
        print(f"[CONFIG SAVE ERROR]: {e}")
        return False
    finally:
        if conn:
            conn.close()


def set_encrypted_config_db(key, plain_value):
    """Encrypts sensitive OAuth Client IDs/Secrets using AES-256 before storing in SQLite."""
    from vault_crypto import encrypt_bytes
    if not plain_value:
        return False
    enc_str = encrypt_bytes(plain_value.strip().encode("utf-8")).decode("utf-8")
    return set_system_config_db(key, enc_str)


def get_decrypted_config_db(key, default=""):
    """Decrypts AES-256 stored OAuth Client IDs/Secrets in memory."""
    from vault_crypto import decrypt_bytes
    raw = get_system_config_db(key, "")
    if not raw:
        return default
    try:
        return decrypt_bytes(raw.encode("utf-8")).decode("utf-8")
    except Exception:
        return raw


# ========================================================================
# 🎛️ FEATURE FLAGS & USER NOTIFICATIONS HELPERS
# ========================================================================
def get_all_feature_flags_db():
    conn = None
    try:
        conn = get_db_connection()
        rows = conn.execute("SELECT * FROM feature_flags ORDER BY rowid ASC").fetchall()
        return [dict(r) for r in rows]
    except sqlite3.Error:
        return []
    finally:
        if conn:
            conn.close()


def get_feature_flags_map_db():
    return {f["feature_key"]: bool(f["is_enabled"]) for f in get_all_feature_flags_db()}


def push_notification_db(target_user_id, title, message, category="system", action_url="/"):
    conn = None
    target_url = action_url or "/"
    try:
        conn = get_db_connection()
        conn.execute(
            "INSERT INTO notifications (target_user_id, title, message, category, action_url, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
            (target_user_id, title, message, category, target_url, time.time())
        )
        conn.commit()
    except sqlite3.Error as e:
        print(f"[NOTIFICATION INSERT ERROR]: {e}")
    finally:
        if conn:
            conn.close()

    # Trigger Real-Time Mobile Web Push Notification with Actionable Deep-Link URL
    try:
        from push_service import send_push_to_user, send_push_to_all_users
        if str(target_user_id) == "all":
            send_push_to_all_users(title, message, url=target_url, tag=f"ps-{category}")
        elif target_user_id:
            send_push_to_user(str(target_user_id), title, message, url=target_url, tag=f"ps-{category}")
    except Exception:
        pass


def toggle_feature_flag_db(feature_key, is_enabled):
    conn = None
    try:
        conn = get_db_connection()
        row = conn.execute("SELECT feature_name, description FROM feature_flags WHERE feature_key = ?", (feature_key,)).fetchone()
        if not row:
            return False
        val = 1 if is_enabled else 0
        conn.execute(
            "UPDATE feature_flags SET is_enabled = ?, updated_at = ? WHERE feature_key = ?",
            (val, time.time(), feature_key)
        )
        conn.commit()

        if val == 1:
            push_notification_db(
                "all",
                f"New Feature Enabled: {row['feature_name']}",
                row["description"] or f"{row['feature_name']} is now available in your workspace!",
                "feature",
                action_url=f"/?open=feature&key={feature_key}"
            )
        return True
    except sqlite3.Error as e:
        print(f"[FEATURE TOGGLE ERROR]: {e}")
        return False
    finally:
        if conn:
            conn.close()


# ========================================================================
# 🔐 MASTER PASSWORD & CONFIG HELPERS
# ========================================================================
def get_stored_password_hash():
    """Returns the hashed master vault password from SQLite."""
    conn = None
    try:
        conn = get_db_connection()
        row = conn.execute("SELECT value FROM system_config WHERE key = 'master_password'").fetchone()
        return row['value'] if row else None
    except sqlite3.Error as e:
        print(f"[PASSWORD FETCH ERROR]: {e}")
        return None
    finally:
        if conn:
            conn.close()


def update_master_password(new_password):
    """Updates the hashed master vault password in SQLite."""
    conn = None
    try:
        conn = get_db_connection()
        conn.execute(
            "INSERT OR REPLACE INTO system_config (key, value) VALUES ('master_password', ?)",
            (generate_password_hash(new_password),)
        )
        conn.commit()
        return True, "Master password updated successfully!"
    except sqlite3.Error as e:
        return False, f"Database error: {e}"
    finally:
        if conn:
            conn.close()


# ========================================================================
# 📱 QR SESSIONS & REMOTE RESTRICTIONS DB OPERATIONS
# ========================================================================
def create_qr_session_db(device_label="Desktop"):
    """Creates a new pending QR pairing session and purges stale pending rows."""
    now = time.time()
    session_id = str(uuid.uuid4())
    conn = None
    try:
        conn = get_db_connection()
        conn.execute("DELETE FROM secure_qr_vault WHERE status = 'pending' AND ? - created_at > 30", (now,))
        conn.execute('''
            INSERT INTO secure_qr_vault 
            (session_id, status, created_at, device_info, is_restricted, mask_folders, disable_profile, allow_print, hide_quota, mask_emails, hide_dashboard, hide_inactive_drives, hide_social_sharing) 
            VALUES (?, 'pending', ?, ?, 1, 0, 1, 1, 1, 1, 1, 1, 1)
        ''', (session_id, now, device_label))
        conn.commit()
        return session_id
    except sqlite3.Error as e:
        print(f"[QR CREATE ERROR]: {e}")
        raise
    finally:
        if conn:
            conn.close()


def get_qr_session_db(session_id):
    """Fetches a QR session record by session_id including owner_id and all restriction flags."""
    conn = None
    try:
        conn = get_db_connection()
        row = conn.execute('''
            SELECT session_id, owner_id, approved_by_device, status, created_at, device_info,
                   is_restricted, mask_folders, disable_profile, allow_print,
                   hide_quota, mask_emails, hide_dashboard, hide_inactive_drives, hide_social_sharing
            FROM secure_qr_vault WHERE session_id = ?
        ''', (session_id,)).fetchone()
        return dict(row) if row else None
    except sqlite3.Error as e:
        print(f"[QR FETCH ERROR]: {e}")
        return None
    finally:
        if conn:
            conn.close()


def approve_qr_session_db(session_id, owner_id=None, approved_by_device="Mobile Device"):
    """Marks a pending QR session as authenticated and saves the approving mobile device name."""
    conn = None
    try:
        conn = get_db_connection()
        if owner_id:
            conn.execute('''
                UPDATE secure_qr_vault 
                SET status = 'authenticated', owner_id = ?, approved_by_device = ?, created_at = ?, is_restricted = 1, disable_profile = 1 
                WHERE session_id = ?
            ''', (owner_id, approved_by_device, time.time(), session_id))
        else:
            conn.execute('''
                UPDATE secure_qr_vault 
                SET status = 'authenticated', approved_by_device = ?, created_at = ?, is_restricted = 1, disable_profile = 1 
                WHERE session_id = ?
            ''', (approved_by_device, time.time(), session_id))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[QR APPROVE ERROR]: {e}")
    finally:
        if conn:
            conn.close()


def list_authenticated_qr_sessions_db(owner_id=None):
    """Returns currently active paired desktop sessions (optionally scoped by owner_id)."""
    conn = None
    try:
        conn = get_db_connection()
        if owner_id:
            rows = conn.execute('''
                SELECT session_id, owner_id, approved_by_device, device_info, created_at,
                       is_restricted, mask_folders, disable_profile, allow_print,
                       hide_quota, mask_emails, hide_dashboard, hide_inactive_drives, hide_social_sharing
                FROM secure_qr_vault WHERE status = 'authenticated' AND owner_id = ? ORDER BY created_at DESC
            ''', (owner_id,)).fetchall()
        else:
            rows = conn.execute('''
                SELECT session_id, owner_id, approved_by_device, device_info, created_at,
                       is_restricted, mask_folders, disable_profile, allow_print,
                       hide_quota, mask_emails, hide_dashboard, hide_inactive_drives, hide_social_sharing
                FROM secure_qr_vault WHERE status = 'authenticated' ORDER BY created_at DESC
            ''').fetchall()
        return [{
            "session_id": r["session_id"],
            "owner_id": r["owner_id"],
            "approved_by_device": r["approved_by_device"] or "Mobile Device",
            "device_info": r["device_info"] or "Desktop Session",
            "connected_at": r["created_at"],
            "is_restricted": bool(r["is_restricted"]),
            "mask_folders": bool(r["mask_folders"]),
            "disable_profile": bool(r["disable_profile"]),
            "allow_print": bool(r["allow_print"]),
            "hide_quota": bool(r["hide_quota"]),
            "mask_emails": bool(r["mask_emails"]),
            "hide_dashboard": bool(r["hide_dashboard"]),
            "hide_inactive_drives": bool(r["hide_inactive_drives"]),
            "hide_social_sharing": bool(r["hide_social_sharing"])
        } for r in rows]
    except sqlite3.Error as e:
        print(f"[QR LIST ERROR]: {e}")
        return []
    finally:
        if conn:
            conn.close()


def update_qr_restriction_field_db(session_id, field, bool_val):
    """Updates a specific live restriction toggle for one or all paired desktops."""
    allowed = [
        'is_restricted', 'mask_folders', 'disable_profile', 'allow_print',
        'hide_quota', 'mask_emails', 'hide_dashboard',
        'hide_inactive_drives', 'hide_social_sharing'
    ]
    if field not in allowed:
        return False
    val = 1 if bool_val else 0
    conn = None
    try:
        conn = get_db_connection()
        if session_id == 'all':
            conn.execute(f"UPDATE secure_qr_vault SET {field} = ? WHERE status = 'authenticated'", (val,))
        else:
            conn.execute(f"UPDATE secure_qr_vault SET {field} = ? WHERE session_id = ?", (val, session_id))
        conn.commit()
        return True
    except sqlite3.Error as e:
        print(f"[QR RESTRICTION UPDATE ERROR]: {e}")
        return False
    finally:
        if conn:
            conn.close()


def terminate_qr_session_db(session_id='all'):
    """Terminates one specific desktop session or all active QR sessions."""
    conn = None
    try:
        conn = get_db_connection()
        if session_id == 'all' or not session_id:
            conn.execute("UPDATE secure_qr_vault SET status = 'terminated' WHERE status = 'authenticated'")
        else:
            conn.execute("UPDATE secure_qr_vault SET status = 'terminated' WHERE session_id = ?", (session_id,))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[QR TERMINATE ERROR]: {e}")
    finally:
        if conn:
            conn.close()


# ========================================================================
# ☁️ MULTI-ACCOUNT CLOUD DB OPERATIONS
# ========================================================================
def get_cloud_account_db(account_id):
    conn = None
    try:
        conn = get_db_connection()
        row = conn.execute("SELECT * FROM cloud_accounts WHERE account_id = ?", (account_id,)).fetchone()
        return dict(row) if row else None
    except sqlite3.Error as e:
        print(f"[CLOUD ACCOUNT FETCH ERROR]: {e}")
        return None
    finally:
        if conn:
            conn.close()


def get_first_enabled_cloud_account_db():
    conn = None
    try:
        conn = get_db_connection()
        row = conn.execute("SELECT * FROM cloud_accounts WHERE is_enabled = 1 LIMIT 1").fetchone()
        return dict(row) if row else None
    except sqlite3.Error:
        return None
    finally:
        if conn:
            conn.close()


def get_all_cloud_accounts_db():
    conn = None
    try:
        conn = get_db_connection()
        rows = conn.execute("SELECT * FROM cloud_accounts ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]
    except sqlite3.Error as e:
        print(f"[CLOUD ACCOUNTS LIST ERROR]: {e}")
        return []
    finally:
        if conn:
            conn.close()


def save_or_update_cloud_account_db(provider, email, custom_name, access_token, refresh_token, expires_at):
    conn = None
    try:
        conn = get_db_connection()
        existing = conn.execute(
            "SELECT account_id, refresh_token, custom_name FROM cloud_accounts WHERE provider = ? AND email = ?",
            (provider, email)
        ).fetchone()

        final_display = custom_name if custom_name else email
        if existing:
            acc_id = existing["account_id"]
            final_refresh = refresh_token if refresh_token else existing["refresh_token"]
            name_to_save = custom_name if custom_name else (existing["custom_name"] or email)
            conn.execute('''
                UPDATE cloud_accounts
                SET access_token = ?, refresh_token = ?, expires_at = ?, custom_name = ?, is_enabled = 1, token_status = 'valid'
                WHERE account_id = ?
            ''', (access_token, final_refresh, expires_at, name_to_save, acc_id))
        else:
            prefix = "goog_" if provider == "google" else "oned_"
            acc_id = f"{prefix}{uuid.uuid4().hex[:8]}"
            conn.execute('''
                INSERT INTO cloud_accounts 
                (account_id, provider, custom_name, email, access_token, refresh_token, expires_at, is_enabled, token_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'valid')
            ''', (acc_id, provider, final_display, email, access_token, refresh_token, expires_at))
        conn.commit()
        return acc_id
    except sqlite3.Error as e:
        print(f"[CLOUD ACCOUNT SAVE ERROR]: {e}")
        return None
    finally:
        if conn:
            conn.close()


def update_cloud_account_tokens_db(account_id, access_token, refresh_token, expires_at, status='valid'):
    conn = None
    try:
        conn = get_db_connection()
        conn.execute('''
            UPDATE cloud_accounts
            SET access_token = ?, refresh_token = ?, expires_at = ?, token_status = ?
            WHERE account_id = ?
        ''', (access_token, refresh_token, expires_at, status, account_id))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[TOKEN UPDATE ERROR]: {e}")
    finally:
        if conn:
            conn.close()


def set_cloud_account_status_db(account_id, status):
    conn = None
    try:
        conn = get_db_connection()
        conn.execute("UPDATE cloud_accounts SET token_status = ? WHERE account_id = ?", (status, account_id))
        conn.commit()
    except sqlite3.Error:
        pass
    finally:
        if conn:
            conn.close()


def modify_cloud_account_db(account_id, action, value=None):
    conn = None
    try:
        conn = get_db_connection()
        if action == 'toggle':
            conn.execute("UPDATE cloud_accounts SET is_enabled = ? WHERE account_id = ?", (1 if value else 0, account_id))
        elif action == 'rename':
            row = conn.execute("SELECT email FROM cloud_accounts WHERE account_id = ?", (account_id,)).fetchone()
            final_name = value if value else (row['email'] if row else "Cloud Drive")
            conn.execute("UPDATE cloud_accounts SET custom_name = ? WHERE account_id = ?", (final_name, account_id))
            conn.execute("UPDATE imported_assets SET account_name = ? WHERE account_id = ?", (final_name, account_id))
        elif action == 'delete':
            conn.execute("DELETE FROM cloud_accounts WHERE account_id = ?", (account_id,))
            conn.execute("DELETE FROM imported_assets WHERE account_id = ?", (account_id,))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[CLOUD ACCOUNT MODIFY ERROR]: {e}")
    finally:
        if conn:
            conn.close()


# ========================================================================
# 📂 IMPORTED CLOUD ASSETS & PRINT QUEUE DB OPERATIONS
# ========================================================================
def save_imported_asset_db(cloud_id, name, asset_type, children_tree, provider, account_id, account_name, owner_id='admin'):
    conn = None
    try:
        conn = get_db_connection()
        conn.execute('''
            INSERT OR REPLACE INTO imported_assets 
            (cloud_id, owner_id, name, type, children_data, session_id, provider, account_id, account_name)
            VALUES (?, ?, ?, ?, ?, 'core_authenticated_user', ?, ?, ?)
        ''', (cloud_id, owner_id, name, asset_type, json.dumps(children_tree), provider, account_id, account_name))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[ASSET SAVE ERROR]: {e}")
    finally:
        if conn:
            conn.close()


def get_all_imported_assets_db(owner_id=None):
    conn = None
    try:
        conn = get_db_connection()
        if owner_id:
            rows = conn.execute("SELECT * FROM imported_assets WHERE owner_id = ?", (owner_id,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM imported_assets").fetchall()
        return [dict(r) for r in rows]
    except sqlite3.Error:
        return []
    finally:
        if conn:
            conn.close()


def get_print_queue_db(owner_id=None):
    conn = None
    try:
        conn = get_db_connection()
        if owner_id:
            rows = conn.execute("SELECT * FROM print_queue WHERE owner_id = ? ORDER BY added_at DESC", (owner_id,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM print_queue ORDER BY added_at DESC").fetchall()
        return [{
            "item_path": r["item_path"], "name": r["name"], "type": "file", "file_type": r["file_type"],
            "size": r["size"], "cloud_id": r["cloud_id"], "account_id": r["account_id"],
            "account_name": r["account_name"], "provider": r["provider"]
        } for r in rows]
    except sqlite3.Error:
        return []
    finally:
        if conn:
            conn.close()


def add_to_print_queue_db(data):
    conn = None
    try:
        conn = get_db_connection()
        conn.execute('''
            INSERT OR REPLACE INTO print_queue 
            (item_path, owner_id, name, file_type, size, cloud_id, account_id, account_name, provider, added_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', (
            data.get('item_path'), data.get('owner_id', 'admin'), data.get('name'), data.get('file_type', 'pdf'),
            int(data.get('size', 0)), data.get('cloud_id', ''),
            data.get('account_id', ''), data.get('account_name', 'Local Vault'),
            data.get('provider', 'local'), time.time()
        ))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[PRINT QUEUE ADD ERROR]: {e}")
    finally:
        if conn:
            conn.close()


def remove_from_print_queue_db(item_path):
    conn = None
    try:
        conn = get_db_connection()
        if item_path == 'all':
            conn.execute("DELETE FROM print_queue")
        else:
            conn.execute("DELETE FROM print_queue WHERE item_path = ?", (item_path,))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[PRINT QUEUE REMOVE ERROR]: {e}")
    finally:
        if conn:
            conn.close()


# ========================================================================
# ⚡ REAL-TIME UPLOAD SYNC EVENTS DB OPERATIONS
# ========================================================================
def record_sync_event_db(event_type, filename, folder_path):
    conn = None
    try:
        conn = get_db_connection()
        conn.execute('''
            INSERT INTO vault_sync_events (event_type, filename, folder_path, created_at)
            VALUES (?, ?, ?, ?)
        ''', (event_type, filename, folder_path or 'Root Vault', time.time()))
        conn.commit()
    except sqlite3.Error as e:
        print(f"[SYNC EVENT RECORD ERROR]: {e}")
    finally:
        if conn:
            conn.close()


def get_latest_sync_state_db():
    conn = None
    try:
        conn = get_db_connection()
        ev = conn.execute(
            "SELECT event_id, event_type, filename, folder_path, created_at FROM vault_sync_events ORDER BY event_id DESC LIMIT 1"
        ).fetchone()
        cnt = conn.execute("SELECT COUNT(*) as c FROM secure_qr_vault WHERE status = 'authenticated'").fetchone()
        latest = None
        if ev and ev["event_id"]:
            latest = {
                "event_id": ev["event_id"],
                "event_type": ev["event_type"],
                "filename": ev["filename"],
                "folder_path": ev["folder_path"],
                "created_at": ev["created_at"]
            }
        return latest, (cnt["c"] if cnt else 0)
    except sqlite3.Error:
        return None, 0
    finally:
        if conn:
            conn.close()


# ========================================================================
# 👥 GROUPS, FRIENDS & LIVE PEER-TO-PEER VAULT SHARING DB HELPERS
# ========================================================================
def search_users_for_connection_db(current_user_id, query):
    q = f"%{query.strip().lower()}%"
    conn = None
    try:
        conn = get_db_connection()
        rows = conn.execute('''
            SELECT user_id, full_name, email FROM users
            WHERE user_id != ? AND (LOWER(email) LIKE ? OR LOWER(full_name) LIKE ? OR LOWER(user_id) LIKE ?)
            LIMIT 10
        ''', (current_user_id, q, q, q)).fetchall()
        results = []
        for r in rows:
            uid = r["user_id"]
            rel = conn.execute('''
                SELECT conn_id, sender_id, status FROM user_connections
                WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
            ''', (current_user_id, uid, uid, current_user_id)).fetchone()
            results.append({
                "user_id": uid,
                "full_name": r["full_name"] or r["email"].split("@")[0],
                "email": r["email"],
                "connection_status": rel["status"] if rel else "none",
                "is_incoming": bool(rel and rel["status"] == "pending" and rel["sender_id"] == uid),
                "conn_id": rel["conn_id"] if rel else ""
            })
        return results
    finally:
        if conn:
            conn.close()


def send_friend_request_db(sender_id, receiver_id):
    if sender_id == receiver_id:
        return False, "You cannot add yourself."
    conn = None
    try:
        conn = get_db_connection()
        existing = conn.execute('''
            SELECT conn_id, status FROM user_connections
            WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
        ''', (sender_id, receiver_id, receiver_id, sender_id)).fetchone()
        if existing:
            if existing["status"] == "accepted":
                return False, "Already connected!"
            conn.execute("UPDATE user_connections SET status = 'accepted' WHERE conn_id = ?", (existing["conn_id"],))
            conn.commit()
            return True, "Friend request accepted!"

        conn_id = f"cn_{uuid.uuid4().hex[:10]}"
        conn.execute('''
            INSERT INTO user_connections (conn_id, sender_id, receiver_id, status, created_at)
            VALUES (?, ?, ?, 'pending', ?)
        ''', (conn_id, sender_id, receiver_id, time.time()))
        sender = conn.execute("SELECT full_name, email FROM users WHERE user_id = ?", (sender_id,)).fetchone()
        s_name = (sender["full_name"] or sender["email"]) if sender else "Someone"
        conn.commit()
        push_notification_db(
            receiver_id,
            "New Friend Request",
            f"{s_name} wants to connect with you on PrintSafe Cloud.",
            "social",
            action_url=f"/?open=connections&tab=requests&id={conn_id}"
        )
        return True, "Connection request sent!"
    finally:
        if conn:
            conn.close()


def respond_friend_request_db(conn_id, user_id, accept=True):
    conn = None
    try:
        conn = get_db_connection()
        if accept:
            conn.execute("UPDATE user_connections SET status = 'accepted' WHERE conn_id = ? AND receiver_id = ?", (conn_id, user_id))
        else:
            conn.execute("DELETE FROM user_connections WHERE conn_id = ? AND (receiver_id = ? OR sender_id = ?)", (conn_id, user_id, user_id))
        conn.commit()
        return True
    finally:
        if conn:
            conn.close()


def get_user_social_circle_db(user_id):
    conn = None
    try:
        conn = get_db_connection()
        f_rows = conn.execute('''
            SELECT c.conn_id, u.user_id, u.full_name, u.email
            FROM user_connections c
            JOIN users u ON u.user_id = CASE WHEN c.sender_id = ? THEN c.receiver_id ELSE c.sender_id END
            WHERE (c.sender_id = ? OR c.receiver_id = ?) AND c.status = 'accepted'
        ''', (user_id, user_id, user_id)).fetchall()
        friends = [{
            "conn_id": r["conn_id"],
            "user_id": r["user_id"],
            "full_name": r["full_name"] or r["email"].split("@")[0],
            "email": r["email"]
        } for r in f_rows]

        p_rows = conn.execute('''
            SELECT c.conn_id, u.user_id, u.full_name, u.email
            FROM user_connections c
            JOIN users u ON u.user_id = c.sender_id
            WHERE c.receiver_id = ? AND c.status = 'pending'
        ''', (user_id,)).fetchall()
        pending = [{
            "conn_id": r["conn_id"],
            "user_id": r["user_id"],
            "full_name": r["full_name"] or r["email"].split("@")[0],
            "email": r["email"]
        } for r in p_rows]

        g_rows = conn.execute('''
            SELECT g.group_id, g.name, g.description, g.created_by, m.role
            FROM vault_groups g
            JOIN vault_group_members m ON g.group_id = m.group_id
            WHERE m.user_id = ?
            ORDER BY g.created_at DESC
        ''', (user_id,)).fetchall()
        groups = []
        for g in g_rows:
            mem_cnt = conn.execute("SELECT COUNT(*) as c FROM vault_group_members WHERE group_id = ?", (g["group_id"],)).fetchone()["c"]
            groups.append({
                "group_id": g["group_id"],
                "name": g["name"],
                "description": g["description"],
                "role": g["role"],
                "member_count": mem_cnt
            })

        return {"friends": friends, "pending_requests": pending, "groups": groups}
    finally:
        if conn:
            conn.close()


def create_vault_group_db(creator_id, name, description="", member_ids=None):
    conn = None
    clean_name = name.strip()
    added_members = [mid for mid in set(member_ids or []) if mid and mid != creator_id]
    creator_label = "Someone"
    try:
        conn = get_db_connection()
        group_id = f"grp_{uuid.uuid4().hex[:8]}"
        now = time.time()
        conn.execute(
            "INSERT INTO vault_groups (group_id, name, description, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
            (group_id, clean_name, description.strip(), creator_id, now)
        )
        conn.execute(
            "INSERT INTO vault_group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)",
            (group_id, creator_id, now)
        )
        for mid in added_members:
            conn.execute(
                "INSERT INTO vault_group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
                (group_id, mid, now)
            )
        c_row = conn.execute("SELECT full_name, email FROM users WHERE user_id = ?", (creator_id,)).fetchone()
        if c_row:
            creator_label = c_row["full_name"] or c_row["email"].split("@")[0]
        conn.commit()

        for mid in added_members:
            push_notification_db(
                mid,
                f"Added to Group: {clean_name}",
                f"{creator_label} added you to the vault group '{clean_name}'.",
                "social",
                action_url=f"/?open=connections&tab=groups&id={group_id}"
            )
        return group_id
    finally:
        if conn:
            conn.close()


def share_vault_item_db(owner_id, targets, item_payload):
    """targets = [{'type': 'user'|'group', 'id': '...'}]"""
    conn = None
    recipient_uids = set()
    owner_label = "A peer"
    item_name = item_payload.get("name", "Shared Item")
    item_type = item_payload.get("type", "file")
    last_share_id = ""
    try:
        conn = get_db_connection()
        now = time.time()
        cached_children_json = json.dumps(item_payload.get("children") or [])

        o_row = conn.execute("SELECT full_name, email FROM users WHERE user_id = ?", (owner_id,)).fetchone()
        if o_row:
            owner_label = o_row["full_name"] or o_row["email"].split("@")[0]

        for t in targets:
            t_type = t.get("type")
            t_id = t.get("id")
            if not t_type or not t_id:
                continue
            share_id = f"shr_{uuid.uuid4().hex[:10]}"
            last_share_id = share_id
            conn.execute('''
                INSERT INTO shared_vault_items
                (share_id, owner_id, target_type, target_id, item_type, item_name, item_path, file_type, size, provider, cloud_id, account_id, account_name, storage_id, remote_path, cached_children, allow_print, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                share_id, owner_id, t_type, t_id,
                item_type,
                item_name,
                item_payload.get("item_path", ""),
                item_payload.get("file_type", "pdf"),
                int(item_payload.get("size", 0)),
                item_payload.get("provider", "google"),
                item_payload.get("cloud_id", ""),
                item_payload.get("account_id", ""),
                item_payload.get("account_name", "Shared Vault"),
                item_payload.get("storage_id", ""),
                item_payload.get("remote_path", ""),
                cached_children_json,
                1 if item_payload.get("allow_print", True) else 0,
                now
            ))

            if t_type == "user" and t_id != owner_id:
                recipient_uids.add(t_id)
            elif t_type == "group":
                m_rows = conn.execute(
                    "SELECT user_id FROM vault_group_members WHERE group_id = ? AND user_id != ?",
                    (t_id, owner_id)
                ).fetchall()
                for mr in m_rows:
                    recipient_uids.add(mr["user_id"])

        conn.commit()
        record_sync_event_db("live_share", item_name, "Shared Circle")

        for r_uid in recipient_uids:
            push_notification_db(
                r_uid,
                "New Shared Document",
                f"{owner_label} shared '{item_name}' with you.",
                "social",
                action_url=f"/?open=shared&id={last_share_id}&type={item_type}"
            )
        return True
    finally:
        if conn:
            conn.close()


def _find_folder_children_in_tree(nodes, target_cloud_id="", target_name="", path_segments=None):
    """Recursively searches a mounted asset tree by path segments, cloud_id, or folder name."""
    if not isinstance(nodes, list):
        return None

    if path_segments and len(path_segments) > 1:
        walker = nodes
        matched_node = None
        for seg in path_segments:
            found = next(
                (n for n in walker if isinstance(n, dict) and n.get("type") == "folder" and str(n.get("name") or "") == seg),
                None
            )
            if not found:
                matched_node = None
                break
            matched_node = found
            walker = found.get("children") or []
        if matched_node is not None:
            return matched_node.get("children") or []

    for node in nodes:
        if not isinstance(node, dict) or node.get("type") != "folder":
            continue
        if target_cloud_id and str(node.get("cloud_id") or "") == str(target_cloud_id):
            return node.get("children") or []
        if target_name and str(node.get("name") or "") == str(target_name):
            return node.get("children") or []
        nested = _find_folder_children_in_tree(node.get("children") or [], target_cloud_id, target_name)
        if nested is not None:
            return nested
    return None


def get_shared_items_for_user_db(user_id):
    conn = None
    try:
        conn = get_db_connection()
        g_rows = conn.execute("SELECT group_id FROM vault_group_members WHERE user_id = ?", (user_id,)).fetchall()
        group_ids = [r["group_id"] for r in g_rows]

        placeholders = ",".join(["?"] * len(group_ids)) if group_ids else "''"
        query = f'''
            SELECT s.*,
                   u.full_name as owner_name,
                   u.email as owner_email,
                   tu.full_name as target_user_name,
                   tu.email as target_user_email,
                   vg.name as target_group_name
            FROM shared_vault_items s
            LEFT JOIN users u ON s.owner_id = u.user_id
            LEFT JOIN users tu ON (s.target_type = 'user' AND s.target_id = tu.user_id)
            LEFT JOIN vault_groups vg ON (s.target_type = 'group' AND s.target_id = vg.group_id)
            WHERE (s.target_type = 'user' AND (s.target_id = ? OR s.owner_id = ?))
               OR (s.target_type = 'group' AND s.target_id IN ({placeholders}))
            ORDER BY s.created_at DESC
        '''
        params = [user_id, user_id] + group_ids
        rows = conn.execute(query, params).fetchall()

        owner_ids = list({r["owner_id"] for r in rows if r["owner_id"]})
        assets_by_owner = {}
        acc_status_map = {}
        now_ts = time.time()

        for oid in owner_ids:
            a_rows = conn.execute(
                "SELECT cloud_id, name, children_data FROM imported_assets WHERE owner_id = ? AND type = 'folder'",
                (oid,)
            ).fetchall()
            parsed_assets = []
            for ar in a_rows:
                try:
                    c_tree = json.loads(ar["children_data"]) if ar["children_data"] else []
                except Exception:
                    c_tree = []
                parsed_assets.append({
                    "cloud_id": ar["cloud_id"] or "",
                    "name": ar["name"] or "",
                    "children": c_tree
                })
            assets_by_owner[oid] = parsed_assets

        # Check all cloud accounts referenced by shared items or owned by share owners
        acc_ids_needed = list({str(r["account_id"] or "").strip() for r in rows if r["account_id"]})
        if acc_ids_needed:
            a_placeholders = ",".join(["?"] * len(acc_ids_needed))
            acc_rows = conn.execute(
                f"SELECT account_id, is_enabled, token_status, expires_at, refresh_token FROM cloud_accounts WHERE account_id IN ({a_placeholders})",
                acc_ids_needed
            ).fetchall()
            for ar in acc_rows:
                is_disabled = not bool(ar["is_enabled"])
                status_expired = str(ar["token_status"] or "").lower() in ("expired", "revoked", "error")
                exp_ts = float(ar["expires_at"] or 0)
                no_refresh = not bool(ar["refresh_token"])
                acc_status_map[ar["account_id"]] = is_disabled or status_expired or (exp_ts > 0 and exp_ts < now_ts and no_refresh)

        results = []
        for r in rows:
            item = dict(r)
            item["is_owner"] = (item.get("owner_id") == user_id)
            if item["target_type"] == "group":
                item["target_display_name"] = item.get("target_group_name") or "Group"
            else:
                item["target_display_name"] = (
                    item.get("target_user_name")
                    or (item.get("target_user_email") or "").split("@")[0]
                    or "Friend"
                )

            acc_id = str(item.get("account_id") or "").strip()
            prov = str(item.get("provider") or "").lower()
            is_drive_expired = False
            if prov in ("google", "onedrive"):
                if acc_id:
                    is_drive_expired = acc_status_map.get(acc_id, True)
                else:
                    is_drive_expired = True

            item["owner_drive_expired"] = bool(is_drive_expired)

            if is_drive_expired and not item["is_owner"]:
                notif_title = f"Shared Folder Paused: {item.get('item_name') or 'Folder'}"
                existing_n = conn.execute(
                    "SELECT 1 FROM notifications WHERE target_user_id = ? AND title = ? AND is_read = 0 LIMIT 1",
                    (user_id, notif_title)
                ).fetchone()
                if not existing_n:
                    o_name = item.get("owner_name") or "The owner"
                    p_lbl = prov.upper()
                    conn.execute(
                        "INSERT INTO notifications (target_user_id, title, message, category, action_url, is_read, created_at) VALUES (?, ?, ?, 'social', ?, 0, ?)",
                        (
                            user_id,
                            notif_title,
                            f"{o_name}'s {p_lbl} session expired. Open Shared Files to notify {o_name} to reconnect.",
                            f"/?open=shared&id={item.get('share_id', '')}&type={item.get('item_type', 'folder')}",
                            now_ts
                        )
                    )
                    conn.commit()

            if item.get("item_type") == "folder":
                resolved_children = []
                cid = str(item.get("cloud_id") or "").strip()
                iname = str(item.get("item_name") or "").strip()
                ipath = str(item.get("item_path") or "").strip()
                segments = [s.strip() for s in ipath.split("/") if s.strip()]

                for asset in assets_by_owner.get(item.get("owner_id"), []):
                    if (cid and asset["cloud_id"] == cid) or (iname and asset["name"] == iname):
                        resolved_children = asset["children"]
                        break
                    nested = _find_folder_children_in_tree(asset["children"], cid, iname, segments)
                    if nested is not None:
                        resolved_children = nested
                        break

                if not resolved_children and item.get("cached_children"):
                    try:
                        resolved_children = json.loads(item["cached_children"])
                    except Exception:
                        resolved_children = []

                item["children"] = resolved_children

            results.append(item)
        return results
    finally:
        if conn:
            conn.close()


def revoke_shared_item_db(share_id, user_id=None):
    conn = None
    try:
        conn = get_db_connection()
        row = conn.execute(
            "SELECT item_name, owner_id FROM shared_vault_items WHERE share_id = ?",
            (share_id,)
        ).fetchone()
        if not row:
            return False

        if user_id and row["owner_id"] and row["owner_id"] != user_id and user_id != "admin":
            return False

        conn.execute("DELETE FROM shared_vault_items WHERE share_id = ?", (share_id,))
        conn.commit()
        record_sync_event_db("live_unshare", row["item_name"] or "Shared Item", "Shared Circle")
        return True
    finally:
        if conn:
            conn.close()