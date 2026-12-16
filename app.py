import os
import gc
import uuid
import json
import shutil
import socket
import requests
import urllib3.util.connection as urllib3_cn
from flask import Flask, session, send_from_directory, redirect, url_for, request, jsonify
from werkzeug.utils import secure_filename
from dotenv import load_dotenv
from db_setup import init_db, get_user_social_circle_db, get_shared_items_for_user_db

from push_service import (
    init_push_db,
    get_or_create_vapid_keys,
    save_user_push_subscription,
    remove_user_push_subscription,
    send_push_to_user,
)

init_push_db()

def _allowed_gai_family():
    return socket.AF_INET


urllib3_cn.allowed_gai_family = _allowed_gai_family

if not hasattr(requests.Response, 'status_ok'):
    requests.Response.status_ok = property(lambda self: self.ok)

os.environ['OAUTHLIB_INSECURE_TRANSPORT'] = '1'
load_dotenv()

app = Flask(__name__)
app.secret_key = os.getenv('FLASK_SECRET_KEY', 'secure_vault_super_secret_key')
app.config['SESSION_COOKIE_SECURE'] = False
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'

PENDING_SHARE_DIR = os.path.join(app.root_path, "pending_shared_inbox")
os.makedirs(PENDING_SHARE_DIR, exist_ok=True)

# Ensure forked LSAPI child workers never inherit stale locks or GC state
if hasattr(os, 'register_at_fork'):
    os.register_at_fork(
        after_in_child=lambda: gc.collect()
    )

# Initialize & upgrade SQLite schema
init_db()


@app.context_processor
def inject_app_meta():
    social_bootstrap = {
        "friends": [],
        "pending_requests": [],
        "groups": [],
        "shared_items": []
    }
    try:
        if session.get("is_authenticated"):
            uid = session.get("user_id") or session.get("session_id")
            if uid and uid not in ("user", "shared"):
                circle = get_user_social_circle_db(uid)
                shared = get_shared_items_for_user_db(uid)
                social_bootstrap = {
                    **circle,
                    "shared_items": shared
                }
    except Exception:
        pass

    return {
        "app_version": "v2.2.0",
        "app_name": "PrintSafe Cloud",
        "initial_social_data": social_bootstrap
    }


# ========================================================================
# 📲 PWA MANIFEST, ROOT SERVICE WORKER & MOBILE SHARE-TARGET ROUTES
# ========================================================================
@app.route('/manifest.json')
def serve_pwa_manifest():
    static_dir = os.path.join(app.root_path, 'static')
    return send_from_directory(static_dir, 'manifest.json', mimetype='application/manifest+json')


@app.route('/sw.js')
def serve_pwa_sw():
    static_dir = os.path.join(app.root_path, 'static')
    resp = send_from_directory(static_dir, 'sw.js', mimetype='application/javascript')
    resp.headers['Service-Worker-Allowed'] = '/'
    resp.headers['Cache-Control'] = 'no-cache'
    return resp


@app.route('/share-target', methods=['GET', 'POST'])
def handle_pwa_share_target():
    if request.method == 'POST':
        files = request.files.getlist('shared_files')
        batch_id = uuid.uuid4().hex
        batch_dir = os.path.join(PENDING_SHARE_DIR, batch_id)
        os.makedirs(batch_dir, exist_ok=True)

        saved_meta = []
        for f in files:
            if f and f.filename:
                safe_name = secure_filename(f.filename) or f"shared_{uuid.uuid4().hex[:6]}.pdf"
                save_path = os.path.join(batch_dir, safe_name)
                f.save(save_path)
                saved_meta.append({
                    "name": safe_name,
                    "type": f.mimetype or "application/octet-stream",
                    "size": os.path.getsize(save_path)
                })

        if saved_meta:
            with open(os.path.join(batch_dir, "meta.json"), "w", encoding="utf-8") as mf:
                json.dump(saved_meta, mf)
            session["pending_share_batch_id"] = batch_id
        else:
            shutil.rmtree(batch_dir, ignore_errors=True)

    if not session.get('is_authenticated'):
        return redirect(url_for('auth.login_page'))
    return redirect('/?shared_incoming=1')


@app.route('/api/share-target/pending', methods=['GET'])
def get_pending_server_shared_files():
    if not session.get('is_authenticated'):
        return jsonify({"files": []}), 403

    batch_id = session.get("pending_share_batch_id")
    if not batch_id:
        return jsonify({"files": []})

    batch_dir = os.path.join(PENDING_SHARE_DIR, secure_filename(batch_id))
    meta_file = os.path.join(batch_dir, "meta.json")
    if not os.path.exists(meta_file):
        return jsonify({"files": []})

    try:
        with open(meta_file, "r", encoding="utf-8") as mf:
            meta_list = json.load(mf)
        return jsonify({"batch_id": batch_id, "files": meta_list})
    except Exception:
        return jsonify({"files": []})


@app.route('/api/share-target/file/<batch_id>/<filename>', methods=['GET'])
def download_pending_server_shared_file(batch_id, filename):
    if not session.get('is_authenticated'):
        return jsonify({"error": "Unauthorized"}), 403
    batch_dir = os.path.join(PENDING_SHARE_DIR, secure_filename(batch_id))
    return send_from_directory(batch_dir, secure_filename(filename))


@app.route('/api/share-target/clear', methods=['POST'])
def clear_pending_server_shared_files():
    batch_id = session.pop("pending_share_batch_id", None)
    if batch_id:
        batch_dir = os.path.join(PENDING_SHARE_DIR, secure_filename(batch_id))
        shutil.rmtree(batch_dir, ignore_errors=True)
    return jsonify({"success": True})

# ========================================================================
# 🔔 WEB PUSH NOTIFICATIONS (ANDROID & iOS REAL-TIME ALERTS)
# ========================================================================
@app.route('/api/push/vapid-public-key', methods=['GET'])
def get_vapid_public_key():
    if not session.get('is_authenticated'):
        return jsonify({"error": "Unauthorized"}), 403
    keys = get_or_create_vapid_keys()
    return jsonify({"public_key": keys["public_key"]})


@app.route('/api/push/subscribe', methods=['POST'])
def subscribe_web_push():
    if not session.get('is_authenticated'):
        return jsonify({"error": "Unauthorized"}), 403
    uid = session.get("user_id") or session.get("session_id")
    data = request.get_json(silent=True) or {}
    sub = data.get("subscription")
    if not sub:
        return jsonify({"error": "Missing subscription"}), 400
    ok = save_user_push_subscription(uid, sub, request.headers.get("User-Agent", ""))
    return jsonify({"success": ok})


@app.route('/api/push/unsubscribe', methods=['POST'])
def api_push_unsubscribe():
    data = request.get_json(silent=True) or {}
    endpoint = (data.get('endpoint') or '').strip()
    if endpoint:
        from push_service import remove_user_push_subscription
        remove_user_push_subscription(endpoint)
    return jsonify({"success": True})


@app.route('/api/push/test', methods=['POST'])
def trigger_test_web_push():
    if not session.get('is_authenticated'):
        return jsonify({"error": "Unauthorized"}), 403
    uid = session.get("user_id") or session.get("session_id")
    res = send_push_to_user(
        uid,
        title="PrintSafe Cloud",
        body="Real-time mobile push notifications are active!",
        url="/",
    )
    return jsonify({"success": res["sent"] > 0, "user_id": uid, **res})

# Register ALL Modular Blueprints (including Admin Blueprint)
from routes.auth_routes import auth_bp
from routes.qr_routes import qr_bp
from routes.vault_routes import vault_bp
from routes.cloud_routes import cloud_bp
from routes.admin_routes import admin_bp
from routes.social_routes import social_bp

app.register_blueprint(auth_bp)
app.register_blueprint(qr_bp)
app.register_blueprint(vault_bp)
app.register_blueprint(cloud_bp)
app.register_blueprint(admin_bp)
app.register_blueprint(social_bp)

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=8080, debug=True, threaded=True, ssl_context='adhoc')