import json
from flask import Blueprint, request, jsonify, session
from db_setup import (
    get_db_connection,
    get_cloud_account_db,
    revoke_shared_item_db,
    search_users_for_connection_db,
    send_friend_request_db,
    respond_friend_request_db,
    get_user_social_circle_db,
    create_vault_group_db,
    share_vault_item_db,
    get_shared_items_for_user_db
)
from routes.cloud_routes import get_valid_account_token, _fetch_cloud_folder_children

social_bp = Blueprint("social", __name__)


def _current_uid():
    if not session.get("is_authenticated"):
        return None
    return session.get("user_id") or session.get("session_id")


@social_bp.route("/api/social/circle", methods=["GET"])
def api_get_social_circle():
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403
    data = get_user_social_circle_db(uid)
    shared = get_shared_items_for_user_db(uid)
    return jsonify({"success": True, **data, "shared_items": shared})


@social_bp.route("/api/social/search-users", methods=["GET"])
def api_search_users():
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403
    q = (request.args.get("q") or "").strip()
    if len(q) < 2:
        return jsonify({"users": []})
    return jsonify({"users": search_users_for_connection_db(uid, q)})


@social_bp.route("/api/social/friends/request", methods=["POST"])
def api_send_friend_request():
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403
    target_id = ((request.get_json(silent=True) or {}).get("user_id") or "").strip()
    ok, msg = send_friend_request_db(uid, target_id)
    return jsonify({"success": ok, "message": msg if ok else "", "error": "" if ok else msg})


@social_bp.route("/api/social/friends/respond", methods=["POST"])
def api_respond_friend_request():
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403
    data = request.get_json(silent=True) or {}
    respond_friend_request_db(data.get("conn_id"), uid, bool(data.get("accept", True)))
    return jsonify({"success": True})


@social_bp.route("/api/social/groups", methods=["POST"])
def api_create_group():
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"success": False, "error": "Group name is required"}), 400
    gid = create_vault_group_db(uid, name, data.get("description", ""), data.get("member_ids", []))
    return jsonify({"success": True, "group_id": gid})


@social_bp.route("/api/social/share", methods=["POST"])
def api_share_item():
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403
    data = request.get_json(silent=True) or {}
    targets = data.get("targets") or []
    item = data.get("item") or {}
    if not targets or not item:
        return jsonify({"success": False, "error": "Select at least one person or group"}), 400
    share_vault_item_db(uid, targets, item)
    return jsonify({"success": True, "message": f"Shared '{item.get('name')}' live!"})


@social_bp.route("/api/social/share/revoke", methods=["POST"])
def api_revoke_share():
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403
    share_id = ((request.get_json(silent=True) or {}).get("share_id") or "").strip()
    ok = revoke_shared_item_db(share_id, uid)
    return jsonify({"success": ok})


@social_bp.route("/api/social/shared-folder/<share_id>", methods=["GET"])
def api_open_shared_folder(share_id):
    uid = _current_uid()
    if not uid:
        return jsonify({"error": "Unauthorized"}), 403

    sub_cloud_id = (request.args.get("cloud_id") or "").strip()
    sub_remote_path = (request.args.get("remote_path") or "").strip()

    conn = get_db_connection()
    try:
        share_row = conn.execute(
            "SELECT * FROM shared_vault_items WHERE share_id = ?",
            (share_id,)
        ).fetchone()
        if not share_row:
            return jsonify({"success": False, "error": "Shared folder not found or unshared."}), 404

        share = dict(share_row)

        # Verify access: owner, direct recipient, or member of target group
        has_access = (share["owner_id"] == uid) or (
            share["target_type"] == "user" and share["target_id"] == uid
        )
        if not has_access and share["target_type"] == "group":
            mem = conn.execute(
                "SELECT 1 FROM vault_group_members WHERE group_id = ? AND user_id = ?",
                (share["target_id"], uid)
            ).fetchone()
            has_access = bool(mem)

        if not has_access:
            return jsonify({"success": False, "error": "Access denied to this shared folder."}), 403

        provider = (share.get("provider") or "google").lower()
        target_cloud_id = sub_cloud_id or share.get("cloud_id") or ""
        target_remote_path = sub_remote_path or share.get("remote_path") or ""
        account_id = share.get("account_id") or ""
        storage_id = share.get("storage_id") or ""

        # 1. Fast path: check cached children_data in imported_assets for root shared folder
        if not sub_cloud_id and not sub_remote_path and target_cloud_id:
            asset = conn.execute(
                "SELECT children_data FROM imported_assets WHERE cloud_id = ?",
                (target_cloud_id,)
            ).fetchone()
            if asset and asset["children_data"]:
                try:
                    cached_tree = json.loads(asset["children_data"])
                    if isinstance(cached_tree, list) and len(cached_tree) > 0:
                        return jsonify({"success": True, "items": cached_tree, "share": share})
                except Exception:
                    pass

        # 2. Live fetch from Owner's Google Drive / OneDrive using cloud_routes helpers
        if provider in ("google", "onedrive") and account_id and target_cloud_id:
            acc = get_cloud_account_db(account_id)
            if not acc:
                return jsonify({"success": False, "error": "Owner cloud account disconnected."}), 400
            token = get_valid_account_token(account_id)
            if not token:
                return jsonify({"success": False, "error": "Owner cloud session expired."}), 401
            label = acc.get("custom_name") or acc.get("email") or "Shared Cloud"
            items = _fetch_cloud_folder_children(
                acc["provider"], token, target_cloud_id, account_id, label, depth=0, max_depth=1
            )
            return jsonify({"success": True, "items": items or [], "share": share})

        # 3. Live fetch from Owner's SFTP / FTP Hosting Storage
        if provider in ("sftp", "ftp") and storage_id:
            try:
                from routes.cloud_routes import list_remote_directory_items
                items = list_remote_directory_items(storage_id, target_remote_path or "/")
                return jsonify({"success": True, "items": items or [], "share": share})
            except ImportError:
                pass

        return jsonify({"success": True, "items": [], "share": share})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500
    finally:
        conn.close()