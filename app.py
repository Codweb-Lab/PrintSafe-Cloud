import os
import gc
import requests
from flask import Flask, session
from dotenv import load_dotenv
from db_setup import init_db, get_user_social_circle_db, get_shared_items_for_user_db
import socket
import urllib3.util.connection as urllib3_cn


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