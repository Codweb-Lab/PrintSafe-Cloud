// ========================================================================
// 👥 PRINTSAFE CLOUD — GROUPS, ADD PEOPLE & LIVE SHARING (social_circles.js)
// ========================================================================
window.socialCircleState = {
  friends: [],
  pending_requests: [],
  groups: [],
  shared_items: []
};
window.pendingLiveShareItem = null;
window.activeSocialFilter = null; // { type: 'user'|'group'|'all', id: '...', label: '...', direction: 'all'|'incoming'|'outgoing' }

const _origToggleSidebarDrawer = window.toggleSidebarProviderDrawer;
window.toggleSidebarProviderDrawer = function (provider) {
  if (provider === "groups" || provider === "people") {
    const drawer = document.getElementById(`sidebar-accounts-${provider}`);
    const arrow = document.getElementById(`sidebar-arrow-${provider}`);
    if (drawer) {
      const isOpen =
        drawer.classList.contains("open") ||
        drawer.style.display === "flex" ||
        drawer.style.display === "block";
      if (isOpen) {
        drawer.classList.remove("open");
        drawer.style.display = "none";
        if (arrow) arrow.style.transform = "rotate(0deg)";
      } else {
        drawer.classList.add("open");
        drawer.style.display = "flex";
        drawer.style.flexDirection = "column";
        if (arrow) arrow.style.transform = "rotate(180deg)";
      }
    }
    return;
  }
  if (typeof _origToggleSidebarDrawer === "function") {
    return _origToggleSidebarDrawer(provider);
  }
};

function escapeHtmlSafe(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeJsArg(str) {
  return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

async function loadSocialCircleData() {
  try {
    const res = await fetch("/api/social/circle?t=" + Date.now());
    if (!res.ok) return;
    const data = await res.json();
    if (!data.success) return;

    window.socialCircleState = {
      friends: data.friends || [],
      pending_requests: data.pending_requests || [],
      groups: data.groups || [],
      shared_items: data.shared_items || []
    };

    renderSidebarSocialDrawers();
    renderDashboardSocialCards();

    if (window.activeSocialFilter) {
      renderSharedCircleItemsInExplorer();
    } else if (typeof renderCurrentFolderLevel === "function") {
      renderCurrentFolderLevel();
    }
    if (typeof renderCloudlyDashboardOverview === "function") {
      renderCloudlyDashboardOverview();
    }
  } catch (e) {}
}
window.loadSocialCircleData = loadSocialCircleData;

function renderSidebarSocialDrawers() {
  const { friends, pending_requests, groups, shared_items } = window.socialCircleState;

  const gBadge = document.getElementById("sidebar-groups-count");
  const pBadge = document.getElementById("sidebar-people-count");
  const sBadge = document.getElementById("sidebar-shared-files-count");
  const qPillCount = document.getElementById("qfilter-shared-count");

  if (gBadge) gBadge.innerText = groups.length;
  if (pBadge) {
    pBadge.innerText =
      friends.length + (pending_requests.length > 0 ? ` (+${pending_requests.length})` : "");
  }
  if (sBadge) sBadge.innerText = shared_items.length;
  if (qPillCount) qPillCount.innerText = shared_items.length;

  const gBox = document.getElementById("sidebar-accounts-groups");
  if (gBox) {
    const groupRows = groups
      .map(
        (g) => `
      <button type="button" class="nested-acc-item" style="width:100%;border:none;background:transparent;text-align:left;" onclick="event.stopPropagation(); openSharedCircleExplorer('group', '${escapeJsArg(g.group_id)}', '${escapeJsArg(g.name)}'); if(typeof toggleMobileSidebar==='function') toggleMobileSidebar(false);">
        <div style="display:flex;align-items:center;gap:8px;overflow:hidden;flex:1;">
          <span class="nested-acc-dot online" style="background:#a855f7;"></span>
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(g.name)}</span>
        </div>
        <span style="font-size:10px;color:var(--text-sub);">${g.member_count}</span>
      </button>`
      )
      .join("");

    gBox.innerHTML =
      groupRows +
      `<button type="button" class="nested-acc-item" style="width:100%;border:none;background:transparent;text-align:left;color:var(--accent);margin-top:2px;" onclick="event.stopPropagation(); openSocialCircleModal('groups'); if(typeof toggleMobileSidebar==='function') toggleMobileSidebar(false);">
        <span><i class="ri-add-circle-line"></i> Create Group</span>
      </button>`;
  }

  const pBox = document.getElementById("sidebar-accounts-people");
  if (pBox) {
    const friendRows = friends
      .map(
        (f) => `
      <button type="button" class="nested-acc-item" style="width:100%;border:none;background:transparent;text-align:left;" onclick="event.stopPropagation(); openSharedCircleExplorer('user', '${escapeJsArg(f.user_id)}', '${escapeJsArg(f.full_name)}'); if(typeof toggleMobileSidebar==='function') toggleMobileSidebar(false);">
        <div style="display:flex;align-items:center;gap:8px;overflow:hidden;flex:1;">
          <span class="nested-acc-dot online"></span>
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(f.full_name)}</span>
        </div>
      </button>`
      )
      .join("");

    const reqNotice =
      pending_requests.length > 0
        ? `<button type="button" class="nested-acc-item" style="width:100%;border:none;background:transparent;text-align:left;color:#f59e0b;font-weight:700;" onclick="event.stopPropagation(); openSocialCircleModal('people'); if(typeof toggleMobileSidebar==='function') toggleMobileSidebar(false);">
            <span><i class="ri-user-received-2-line"></i> ${pending_requests.length} Pending Request</span>
          </button>`
        : "";

    pBox.innerHTML =
      reqNotice +
      friendRows +
      `<button type="button" class="nested-acc-item" style="width:100%;border:none;background:transparent;text-align:left;color:var(--accent);margin-top:2px;" onclick="event.stopPropagation(); openSocialCircleModal('people'); if(typeof toggleMobileSidebar==='function') toggleMobileSidebar(false);">
        <span><i class="ri-user-add-line"></i> Find &amp; Add People</span>
      </button>`;
  }
}

function renderDashboardSocialCards() {
  const { friends, groups, shared_items } = window.socialCircleState;

  const sumEl = document.getElementById("dash-social-circle-summary");
  if (sumEl) {
    sumEl.innerText = `${friends.length} ${friends.length === 1 ? "Friend" : "Friends"} • ${groups.length} ${groups.length === 1 ? "Group" : "Groups"}`;
  }

  const stackEl = document.getElementById("dash-social-avatars-stack");
  if (stackEl) {
    const combined = [
      ...friends.map((f) => f.full_name),
      ...groups.map((g) => g.name)
    ].slice(0, 3);
    stackEl.innerHTML = combined
      .map(
        (label, idx) => `
      <span style="width:26px;height:26px;border-radius:50%;background:var(--accent-gradient);color:#fff;font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;border:2px solid var(--surface-card);margin-left:${idx === 0 ? "0" : "-8px"};" title="${escapeHtmlSafe(label)}">
        ${escapeHtmlSafe((label || "U").charAt(0).toUpperCase())}
      </span>`
      )
      .join("");
  }

  const sharedGrid = document.getElementById("dash-live-shared-grid");
  if (sharedGrid) {
    const topShares = shared_items.slice(0, 4);
    sharedGrid.innerHTML = topShares.length
      ? topShares
          .map((s) => {
            const isDir = s.item_type === "folder";
            const icon = isDir
              ? "ri-folder-shared-fill"
              : s.file_type === "pdf"
              ? "ri-file-pdf-2-fill"
              : "ri-image-2-fill";
            const col = isDir ? "#a855f7" : s.file_type === "pdf" ? "#FF8132" : "#7CA1FF";
            const metaLine = s.is_owner
              ? `To ${escapeHtmlSafe(s.target_display_name)}${s.target_type === "group" ? " (Group)" : ""}`
              : `From ${escapeHtmlSafe(s.owner_name || s.owner_email || "Peer")}`;
            return `
            <div class="ps-recent-card" onclick="openSharedItemDirect('${escapeJsArg(s.share_id)}')">
              <div class="ps-recent-icon-box" style="color:${col};"><i class="${icon}"></i></div>
              <div class="ps-recent-meta">
                <div class="ps-recent-title" style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(s.item_name)}</div>
                <div class="ps-recent-sub">
                  <span>${metaLine}</span>
                </div>
              </div>
            </div>`;
          })
          .join("")
      : `<div style="grid-column:1/-1;text-align:center;padding:18px;color:var(--text-sub);font-size:12.5px;">No live shared files or folders yet. Right-click any item to share!</div>`;
  }
}

// ========================================================================
// 🔗 SOURCE ITEM SHARED INDICATOR & RECIPIENTS INSPECTOR
// ========================================================================
function getOutgoingSharesForVaultItem(item, relativePath) {
  if (!item) return [];
  const allShares = (window.socialCircleState && window.socialCircleState.shared_items) || [];
  const itemCid = String(item.cloud_id || "").trim();
  const itemRpath = String(item.remote_path || "").trim();
  const itemRel = String(relativePath || item.item_path || item.name || "").trim();
  const itemName = String(item.name || "").trim();

  return allShares.filter((s) => {
    if (!s.is_owner) return false;
    if (itemCid && s.cloud_id && String(s.cloud_id).trim() === itemCid) return true;
    if (itemRpath && s.remote_path && String(s.remote_path).trim() === itemRpath) return true;
    if (itemRel && s.item_path && String(s.item_path).trim() === itemRel) return true;
    if (itemName && s.item_name && String(s.item_name).trim() === itemName && (!s.cloud_id || !itemCid)) return true;
    return false;
  });
}
window.getOutgoingSharesForVaultItem = getOutgoingSharesForVaultItem;

function getSharedBadgeForVaultItem(item, relativePath) {
  const matches = getOutgoingSharesForVaultItem(item, relativePath);
  if (!matches || matches.length === 0) return "";
  const names = matches.map((m) => m.target_display_name).join(", ");
  const safePath = escapeJsArg(relativePath || item.item_path || item.name);
  const safeName = escapeJsArg(item.name);
  const safeCid = escapeJsArg(item.cloud_id || "");
  const safeRpath = escapeJsArg(item.remote_path || "");
  const safeType = escapeJsArg(item.type || "file");

  return `
    <span onclick="event.stopPropagation(); openSharedRecipientsByMeta('${safeName}', '${safePath}', '${safeCid}', '${safeRpath}', null, '${safeType}');"
          title="Shared with: ${escapeHtmlSafe(names)} (Click to manage)"
          style="display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:800;padding:2px 7px;border-radius:99px;background:rgba(168,85,247,0.16);color:#a855f7;border:1px solid rgba(168,85,247,0.38);cursor:pointer;flex-shrink:0;">
      <i class="ri-share-forward-fill" style="font-size:10.5px;"></i>
      <span>Shared (${matches.length})</span>
    </span>`;
}
window.getSharedBadgeForVaultItem = getSharedBadgeForVaultItem;

function openSharedRecipientsModal(item, relativePath) {
  openSharedRecipientsByMeta(
    item.name,
    relativePath || item.item_path || item.name,
    item.cloud_id || "",
    item.remote_path || "",
    item,
    item.type || "file"
  );
}
window.openSharedRecipientsModal = openSharedRecipientsModal;

function openSharedRecipientsByMeta(itemName, relPath, cloudId, remotePath, fullItemObj = null, itemType = "file") {
  const dummyItem = fullItemObj || {
    name: itemName,
    item_path: relPath,
    cloud_id: cloudId,
    remote_path: remotePath,
    type: itemType
  };
  const matches = getOutgoingSharesForVaultItem(dummyItem, relPath);

  let modal = document.getElementById("shared-recipients-inspector-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "shared-recipients-inspector-modal";
    modal.className = "ps-social-modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }

  const rowsHtml = matches.length
    ? matches
        .map(
          (m) => `
        <div class="cloud-acc-row">
          <div>
            <div style="font-weight:700;font-size:13px;">
              <i class="${m.target_type === "group" ? "ri-team-fill" : "ri-user-smile-fill"}" style="color:${m.target_type === "group" ? "#a855f7" : "#10b981"};"></i>
              ${escapeHtmlSafe(m.target_display_name)}
            </div>
            <div style="font-size:11px;color:var(--text-sub);">
              ${m.target_type === "group" ? "Shared Group" : "Connected Friend"} • ${m.allow_print ? "View & Print Allowed" : "View Only"}
            </div>
          </div>
          <button type="button" class="btn-acc-action danger" onclick="revokeShareAndRefreshInspector('${escapeJsArg(m.share_id)}', '${escapeJsArg(itemName)}', '${escapeJsArg(relPath)}', '${escapeJsArg(cloudId)}', '${escapeJsArg(remotePath)}', '${escapeJsArg(itemType)}')">
            <i class="ri-close-circle-line"></i> Unshare
          </button>
        </div>`
        )
        .join("")
    : `<div class="ps-social-empty-hint">Not shared with anyone currently.</div>`;

  modal.innerHTML = `
    <div class="ps-social-modal-card ps-social-modal-sm">
      <div class="ps-social-modal-header">
        <h3 class="ps-social-modal-title"><i class="ri-group-line"></i> Shared Access Details</h3>
        <button type="button" class="ps-social-modal-close" onclick="document.getElementById('shared-recipients-inspector-modal').style.display='none'"><i class="ri-close-line"></i></button>
      </div>
      <div class="ps-social-modal-body">
        <div class="ps-social-item-banner">
          <i class="${itemType === "folder" ? "ri-folder-shared-fill" : "ri-file-shield-2-fill"}" style="color:var(--accent);font-size:18px;"></i>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtmlSafe(itemName)}</span>
        </div>
        <div class="ps-social-label" style="margin-bottom:8px;">Currently Shared With (${matches.length}):</div>
        <div class="ps-social-list-stack" style="margin-bottom:14px;">${rowsHtml}</div>
        <div class="ps-social-modal-footer">
          <button type="button" class="btn-acc-action" onclick="document.getElementById('shared-recipients-inspector-modal').style.display='none'">Close</button>
          <button type="button" class="btn-primary ps-social-btn-send" onclick="document.getElementById('shared-recipients-inspector-modal').style.display='none'; openLiveShareModal({ name: '${escapeJsArg(itemName)}', cloud_id: '${escapeJsArg(cloudId)}', remote_path: '${escapeJsArg(remotePath)}', type: '${escapeJsArg(itemType)}' }, '${escapeJsArg(relPath)}');">
            <i class="ri-user-add-line"></i> Share With More
          </button>
        </div>
      </div>
    </div>`;

  modal.style.display = "flex";
}
window.openSharedRecipientsByMeta = openSharedRecipientsByMeta;

async function revokeShareAndRefreshInspector(shareId, itemName, relPath, cloudId, remotePath, itemType = "file") {
  // Instant remove from local list & immediately re-render inspector modal
  window.socialCircleState.shared_items = (window.socialCircleState.shared_items || []).filter(
    (s) => String(s.share_id) !== String(shareId)
  );
  openSharedRecipientsByMeta(itemName, relPath, cloudId, remotePath, null, itemType);

  // Run full sync & UI refresh
  await revokeSharedItem(shareId);
  openSharedRecipientsByMeta(itemName, relPath, cloudId, remotePath, null, itemType);
}
window.revokeShareAndRefreshInspector = revokeShareAndRefreshInspector;

// ========================================================================
// MODAL CONTROLLERS: ADD PEOPLE & CREATE GROUPS
// ========================================================================
function openSocialCircleModal(defaultTab = "people") {
  const modal = document.getElementById("social-circle-modal");
  if (!modal) return;
  modal.style.display = "flex";
  switchSocialCircleTab(defaultTab);
  loadSocialCircleData().then(() => {
    renderPendingFriendRequests();
    renderGroupMemberPicker();
    renderMyCircleList();
  });
}
window.openSocialCircleModal = openSocialCircleModal;

function closeSocialCircleModal() {
  const modal = document.getElementById("social-circle-modal");
  if (modal) modal.style.display = "none";
}
window.closeSocialCircleModal = closeSocialCircleModal;

function switchSocialCircleTab(tab) {
  ["people", "groups", "circle"].forEach((t) => {
    document.getElementById(`sc-tab-${t}`)?.classList.toggle("active", t === tab);
    const panel = document.getElementById(`sc-panel-${t}`);
    if (panel) panel.style.display = t === tab ? "block" : "none";
  });
  if (tab === "people") renderPendingFriendRequests();
  if (tab === "groups") renderGroupMemberPicker();
  if (tab === "circle") renderMyCircleList();
}
window.switchSocialCircleTab = switchSocialCircleTab;

function renderPendingFriendRequests() {
  const box = document.getElementById("sc-pending-requests-box");
  if (!box) return;
  const reqs = window.socialCircleState.pending_requests || [];
  if (reqs.length === 0) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML =
    `<div style="font-size:11.5px;font-weight:700;color:#f59e0b;margin-bottom:6px;">Incoming Connection Requests</div>` +
    reqs
      .map(
        (r) => `
      <div class="cloud-acc-row" style="margin-bottom:6px;">
        <div>
          <div style="font-weight:700;font-size:13px;">${escapeHtmlSafe(r.full_name)}</div>
          <div style="font-size:11px;color:var(--text-sub);">${escapeHtmlSafe(r.email)}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn-acc-action primary" onclick="respondFriendReq('${escapeJsArg(r.conn_id)}', true)">Accept</button>
          <button type="button" class="btn-acc-action danger" onclick="respondFriendReq('${escapeJsArg(r.conn_id)}', false)">Decline</button>
        </div>
      </div>`
      )
      .join("");
}

let userSearchDebounce = null;
function searchSocialUsersLive(query) {
  clearTimeout(userSearchDebounce);
  const resBox = document.getElementById("sc-user-search-results");
  if (!resBox) return;
  if ((query || "").trim().length < 2) {
    resBox.innerHTML = `<div class="ps-social-empty-hint">Type at least 2 characters to search users...</div>`;
    return;
  }
  userSearchDebounce = setTimeout(async () => {
    resBox.innerHTML = `<div style="text-align:center;padding:16px;"><div class="vault-spinner small" style="margin:0 auto;"></div></div>`;
    try {
      const res = await fetch(`/api/social/search-users?q=${encodeURIComponent(query.trim())}`);
      const data = await res.json();
      const users = data.users || [];
      resBox.innerHTML = users.length
        ? users
            .map((u) => {
              let btnHtml = `<button type="button" class="btn-acc-action primary" onclick="sendFriendReq('${escapeJsArg(u.user_id)}', this)"><i class="ri-user-add-line"></i> Connect</button>`;
              if (u.connection_status === "accepted") {
                btnHtml = `<span class="version-pill" style="color:#16a34a;border-color:#16a34a;">Connected</span>`;
              } else if (u.is_incoming) {
                btnHtml = `<button type="button" class="btn-acc-action primary" onclick="respondFriendReq('${escapeJsArg(u.conn_id)}', true)">Accept Request</button>`;
              } else if (u.connection_status === "pending") {
                btnHtml = `<span class="version-pill">Request Sent</span>`;
              }
              return `
              <div class="cloud-acc-row">
                <div>
                  <div style="font-weight:700;font-size:13px;">${escapeHtmlSafe(u.full_name)}</div>
                  <div style="font-size:11px;color:var(--text-sub);">${escapeHtmlSafe(u.email)}</div>
                </div>
                ${btnHtml}
              </div>`;
            })
            .join("")
        : `<div class="ps-social-empty-hint">No matching users found on PrintSafe Cloud.</div>`;
    } catch (e) {}
  }, 300);
}
window.searchSocialUsersLive = searchSocialUsersLive;

async function sendFriendReq(userId, btnEl) {
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await fetch("/api/social/friends/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: userId })
    });
    const data = await res.json();
    if (typeof showToast === "function") {
      showToast(data.message || data.error, data.success ? "success" : "error");
    }
    await loadSocialCircleData();
    searchSocialUsersLive(document.getElementById("sc-user-search-input")?.value || "");
  } catch (e) {}
}
window.sendFriendReq = sendFriendReq;

async function respondFriendReq(connId, accept) {
  try {
    await fetch("/api/social/friends/respond", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conn_id: connId, accept })
    });
    if (typeof showToast === "function") {
      showToast(accept ? "Friend connected!" : "Request declined", "info");
    }
    await loadSocialCircleData();
    renderPendingFriendRequests();
    renderMyCircleList();
  } catch (e) {}
}
window.respondFriendReq = respondFriendReq;

function renderGroupMemberPicker() {
  const picker = document.getElementById("sc-group-member-picker");
  if (!picker) return;
  const friends = window.socialCircleState.friends || [];
  picker.innerHTML = friends.length
    ? friends
        .map(
          (f) => `
        <label style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-radius:8px;background:var(--surface-card);cursor:pointer;font-size:12.5px;">
          <span><b>${escapeHtmlSafe(f.full_name)}</b> <span style="color:var(--text-sub);font-size:11px;">(${escapeHtmlSafe(f.email)})</span></span>
          <input type="checkbox" class="sc-group-member-cb" value="${escapeHtmlSafe(f.user_id)}" />
        </label>`
        )
        .join("")
    : `<div class="ps-social-empty-hint" style="padding:10px;">Add friends first to include them in a group.</div>`;
}

async function submitCreateVaultGroup() {
  const name = (document.getElementById("sc-group-name-input")?.value || "").trim();
  const description = (document.getElementById("sc-group-desc-input")?.value || "").trim();
  if (!name) {
    if (typeof showToast === "function") showToast("Please enter a group name.", "error");
    return;
  }
  const member_ids = Array.from(document.querySelectorAll(".sc-group-member-cb:checked")).map(
    (cb) => cb.value
  );
  try {
    const res = await fetch("/api/social/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description, member_ids })
    });
    const data = await res.json();
    if (data.success) {
      if (typeof showToast === "function") showToast(`Group "${name}" created!`, "success");
      document.getElementById("sc-group-name-input").value = "";
      document.getElementById("sc-group-desc-input").value = "";
      await loadSocialCircleData();
      switchSocialCircleTab("circle");
    } else if (typeof showToast === "function") {
      showToast(data.error || "Could not create group", "error");
    }
  } catch (e) {}
}
window.submitCreateVaultGroup = submitCreateVaultGroup;

function renderMyCircleList() {
  const listEl = document.getElementById("sc-my-circle-list");
  const badge = document.getElementById("sc-circle-total-badge");
  const { friends, groups } = window.socialCircleState;
  if (badge) badge.innerText = friends.length + groups.length;
  if (!listEl) return;

  const gHtml = groups
    .map(
      (g) => `
    <div class="cloud-acc-row">
      <div>
        <div style="font-weight:700;font-size:13px;"><i class="ri-team-fill" style="color:#a855f7;"></i> ${escapeHtmlSafe(g.name)}</div>
        <div style="font-size:11px;color:var(--text-sub);">${g.member_count} Members • ${escapeHtmlSafe(g.description || "Shared Group")}</div>
      </div>
      <button type="button" class="btn-acc-action primary" onclick="closeSocialCircleModal(); openSharedCircleExplorer('group', '${escapeJsArg(g.group_id)}', '${escapeJsArg(g.name)}')">Open</button>
    </div>`
    )
    .join("");

  const fHtml = friends
    .map(
      (f) => `
    <div class="cloud-acc-row">
      <div>
        <div style="font-weight:700;font-size:13px;"><i class="ri-user-smile-fill" style="color:#10b981;"></i> ${escapeHtmlSafe(f.full_name)}</div>
        <div style="font-size:11px;color:var(--text-sub);">${escapeHtmlSafe(f.email)}</div>
      </div>
      <button type="button" class="btn-acc-action primary" onclick="closeSocialCircleModal(); openSharedCircleExplorer('user', '${escapeJsArg(f.user_id)}', '${escapeJsArg(f.full_name)}')">Shared Files</button>
    </div>`
    )
    .join("");

  listEl.innerHTML =
    gHtml + fHtml ||
    `<div class="ps-social-empty-hint">No friends or groups connected yet.</div>`;
}

// ========================================================================
// LIVE SHARE MODAL & GOOGLE-DRIVE STYLE SHARED EXPLORER VIEW
// ========================================================================
function openLiveShareModal(item, relativePath) {
  if (!item) return;
  window.pendingLiveShareItem = { ...item, item_path: relativePath || item.path || item.name };
  const modal = document.getElementById("live-share-item-modal");
  const banner = document.getElementById("live-share-item-banner");
  const targetsBox = document.getElementById("live-share-targets-list");
  if (!modal || !targetsBox) return;

  const isFolder = item.type === "folder";
  if (banner) {
    banner.innerHTML = `<i class="${isFolder ? "ri-folder-3-fill" : "ri-file-text-fill"}" style="color:var(--accent);font-size:18px;"></i> <span>${escapeHtmlSafe(item.name)}</span>`;
  }

  const { friends, groups } = window.socialCircleState;
  const groupRows = groups
    .map(
      (g) => `
    <label style="display:flex;align-items:center;justify-content:space-between;padding:7px 10px;border-radius:8px;background:var(--surface-card);cursor:pointer;font-size:12.5px;">
      <span><i class="ri-team-fill" style="color:#a855f7;"></i> <b>${escapeHtmlSafe(g.name)}</b> <span style="font-size:11px;color:var(--text-sub);">(Group • ${g.member_count})</span></span>
      <input type="checkbox" class="live-share-target-cb" data-type="group" value="${escapeHtmlSafe(g.group_id)}" />
    </label>`
    )
    .join("");

  const friendRows = friends
    .map(
      (f) => `
    <label style="display:flex;align-items:center;justify-content:space-between;padding:7px 10px;border-radius:8px;background:var(--surface-card);cursor:pointer;font-size:12.5px;">
      <span><i class="ri-user-smile-fill" style="color:#10b981;"></i> <b>${escapeHtmlSafe(f.full_name)}</b> <span style="font-size:11px;color:var(--text-sub);">(${escapeHtmlSafe(f.email)})</span></span>
      <input type="checkbox" class="live-share-target-cb" data-type="user" value="${escapeHtmlSafe(f.user_id)}" />
    </label>`
    )
    .join("");

  targetsBox.innerHTML =
    groupRows + friendRows ||
    `<div class="ps-social-empty-hint">No friends or groups yet. <a href="javascript:void(0)" onclick="closeLiveShareModal(); openSocialCircleModal('people');" style="color:var(--accent);font-weight:700;">Add People first</a>.</div>`;

  modal.style.display = "flex";
}
window.openLiveShareModal = openLiveShareModal;

function closeLiveShareModal() {
  const modal = document.getElementById("live-share-item-modal");
  if (modal) modal.style.display = "none";
  window.pendingLiveShareItem = null;
}
window.closeLiveShareModal = closeLiveShareModal;

async function submitLiveShareAction() {
  if (!window.pendingLiveShareItem) return;
  const targets = Array.from(document.querySelectorAll(".live-share-target-cb:checked")).map(
    (cb) => ({
      type: cb.dataset.type,
      id: cb.value
    })
  );
  if (targets.length === 0) {
    if (typeof showToast === "function") showToast("Select at least one friend or group.", "error");
    return;
  }
  const allow_print = Boolean(document.getElementById("live-share-allow-print")?.checked);
  try {
    const res = await fetch("/api/social/share", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targets,
        item: { ...window.pendingLiveShareItem, allow_print }
      })
    });
    const data = await res.json();
    if (data.success) {
      if (typeof showToast === "function") showToast(data.message || "Shared live!", "success");
      closeLiveShareModal();
      await loadSocialCircleData();
    } else if (typeof showToast === "function") {
      showToast(data.error || "Failed to share", "error");
    }
  } catch (e) {}
}
window.submitLiveShareAction = submitLiveShareAction;

async function revokeSharedItem(shareId, e) {
  if (e) e.stopPropagation();
  if (!shareId) return;

  // 1. Instant Optimistic UI Removal (0ms latency)
  const prevItems = [...(window.socialCircleState.shared_items || [])];
  window.socialCircleState.shared_items = prevItems.filter(
    (s) => String(s.share_id) !== String(shareId)
  );

  renderSidebarSocialDrawers();
  renderDashboardSocialCards();
  if (window.activeSocialFilter) {
    renderSharedCircleItemsInExplorer();
  } else if (typeof renderCurrentFolderLevel === "function") {
    renderCurrentFolderLevel();
  }
  if (typeof renderCloudlyDashboardOverview === "function") {
    renderCloudlyDashboardOverview();
  }

  if (typeof showToast === "function") showToast("Stopped sharing item.", "info");

  // 2. Sync deletion with backend SQLite DB
  try {
    const res = await fetch("/api/social/share/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ share_id: shareId })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      // Rollback only if backend explicitly rejected
      window.socialCircleState.shared_items = prevItems;
      await loadSocialCircleData();
      if (typeof showToast === "function") showToast("Could not unshare item.", "error");
    } else {
      await loadSocialCircleData();
    }
  } catch (err) {
    window.socialCircleState.shared_items = prevItems;
    await loadSocialCircleData();
  }
}
window.revokeSharedItem = revokeSharedItem;

function openSharedCircleExplorer(type = "all", id = "", label = "Shared Files", direction = "all") {
  window.activeSocialFilter = { type, id, label, direction };
  window.activeWorkspaceTab = "explorer";

  document.querySelectorAll(".rail-btn").forEach((b) => b.classList.remove("active"));
  document.getElementById("nav-shared-files-btn")?.classList.add("active");

  document.querySelectorAll(".quick-filter-pills-bar .filter-pill").forEach((p) => p.classList.remove("active"));
  document.getElementById("qfilter-shared-pill")?.classList.add("active");

  const dashView = document.getElementById("cloudly-dashboard-view");
  const explorerView = document.getElementById("file-manager-dashboard");
  if (dashView) dashView.style.display = "none";
  if (explorerView) explorerView.style.display = "flex";
  renderSharedCircleItemsInExplorer();
}
window.openSharedCircleExplorer = openSharedCircleExplorer;

function setSharedDirectionFilter(direction) {
  if (!window.activeSocialFilter) {
    openSharedCircleExplorer("all", "", "Shared Files", direction);
    return;
  }
  window.activeSocialFilter.direction = direction;
  renderSharedCircleItemsInExplorer();
}
window.setSharedDirectionFilter = setSharedDirectionFilter;

function renderSharedCircleItemsInExplorer() {
    if (window.activeSocialFilter.type === "shared_folder_view") return;
  const grid = document.getElementById("main-explorer-grid");
  const pathDisplay = document.getElementById("current-folder-path-display");
  if (!grid || !window.activeSocialFilter) return;

  const { type, id, label, direction = "all" } = window.activeSocialFilter;
  if (pathDisplay) {
    pathDisplay.innerHTML = `<span onclick="window.activeSocialFilter=null; document.getElementById('qfilter-shared-pill')?.classList.remove('active'); filterVaultByAccount('all');" style="cursor:pointer;">Root Vault</span> <i class="ri-arrow-right-s-line"></i> <span style="color:var(--accent);font-weight:700;">👥 ${escapeHtmlSafe(label)}</span>`;
  }

  let items = window.socialCircleState.shared_items || [];
  if (type === "group" && id) {
    items = items.filter((s) => s.target_type === "group" && s.target_id === id);
  }
  if (type === "user" && id) {
    items = items.filter(
      (s) => s.target_type === "user" && (s.owner_id === id || s.target_id === id)
    );
  }
  if (direction === "incoming") items = items.filter((s) => !s.is_owner);
  if (direction === "outgoing") items = items.filter((s) => s.is_owner);

  const subTabsBar = `
    <div style="grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:8px 12px;border-radius:12px;background:var(--surface-card);border:1px solid var(--border);margin-bottom:4px;">
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" class="filter-pill ${direction === "all" ? "active" : ""}" onclick="setSharedDirectionFilter('all')">All (${(window.socialCircleState.shared_items || []).length})</button>
        <button type="button" class="filter-pill ${direction === "incoming" ? "active" : ""}" onclick="setSharedDirectionFilter('incoming')"><i class="ri-download-2-line"></i> Shared With Me</button>
        <button type="button" class="filter-pill ${direction === "outgoing" ? "active" : ""}" onclick="setSharedDirectionFilter('outgoing')"><i class="ri-upload-2-line"></i> Shared By Me</button>
      </div>
      <button type="button" class="btn-acc-action primary" onclick="openSocialCircleModal('people')"><i class="ri-user-add-line"></i> Manage People &amp; Groups</button>
    </div>`;

  if (items.length === 0) {
    grid.className = "file-grid";
    grid.style.display = "";
    grid.innerHTML =
      subTabsBar +
      `<div style="grid-column:1/-1;text-align:center;color:var(--text-sub);padding:38px 16px;">
        <i class="ri-share-forward-line" style="font-size:42px;opacity:0.5;"></i>
        <div style="font-weight:700;color:var(--text-title);margin-top:6px;">No shared files or folders in this view</div>
        <div style="font-size:12px;margin-top:3px;">Right-click any file or folder in your Vault and click <b>"Share with People / Group"</b>.</div>
      </div>`;
    return;
  }

  grid.className = "file-grid";
  grid.style.display = "";
  grid.innerHTML =
    subTabsBar +
    items
      .map((s) => {
        const isDir = s.item_type === "folder";
        const badgeHtml = s.is_owner
          ? `<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(168,85,247,0.14);color:#a855f7;font-weight:700;">To: ${escapeHtmlSafe(s.target_display_name)}${s.target_type === "group" ? " (Group)" : ""}</span>`
          : `<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(16,185,129,0.14);color:#10b981;font-weight:700;">From: ${escapeHtmlSafe(s.owner_name || "Peer")}${s.target_type === "group" ? ` • ${escapeHtmlSafe(s.target_display_name)}` : ""}</span>`;

        const unshareBtn = s.is_owner
          ? `<button type="button" title="Stop Sharing" onclick="revokeSharedItem('${escapeJsArg(s.share_id)}', event)" style="background:none;border:1px solid var(--border);color:#ef4444;border-radius:6px;padding:2px 6px;font-size:10.5px;cursor:pointer;"><i class="ri-close-circle-line"></i> Unshare</button>`
          : "";

        return `
        <div class="file-card" onclick="openSharedItemDirect('${escapeJsArg(s.share_id)}')">
          <div class="file-thumbnail-zone" style="height:92px;display:flex;align-items:center;justify-content:center;">
            <i class="${isDir ? "ri-folder-shared-fill" : s.file_type === "pdf" ? "ri-file-pdf-2-fill" : "ri-image-2-fill"}" style="font-size:40px;color:${isDir ? "#a855f7" : "#FF8132"};"></i>
          </div>
          <div class="file-info" style="flex-direction:column;align-items:flex-start;gap:6px;">
            <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;">${escapeHtmlSafe(s.item_name)}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;width:100%;gap:4px;flex-wrap:wrap;">
              ${badgeHtml}
              ${unshareBtn}
            </div>
          </div>
        </div>`;
      })
      .join("");
}

window.activeSharedFolderSession = null; // { shareItem, breadcrumbs: [{ label, cloud_id, remote_path }] }

async function openSharedItemDirect(shareId) {
  const item = (window.socialCircleState.shared_items || []).find(
    (s) => String(s.share_id) === String(shareId)
  );
  if (!item) return;

  if (item.item_type === "folder") {
    await openSharedFolderInExplorer(item, null, null, true);
    return;
  }

  if (typeof showIntegratedPreview === "function") {
    if (typeof switchToVaultExplorerFromDash === "function") {
      switchToVaultExplorerFromDash("all");
    }
    showIntegratedPreview(
      item.item_path || item.item_name,
      item.file_type || "pdf",
      null,
      "",
      item.cloud_id || null,
      item.account_id || null,
      item.account_name || "Shared Vault",
      item.provider || "google",
      item.storage_id || null,
      item.remote_path || null
    );
  }
}
window.openSharedItemDirect = openSharedItemDirect;

async function openSharedFolderInExplorer(shareItem, subCloudId = null, subRemotePath = null, resetTrail = false, subLabel = null) {
  window.activeSocialFilter = {
    type: "shared_folder_view",
    id: shareItem.share_id,
    label: shareItem.item_name
  };
  window.activeWorkspaceTab = "explorer";

  if (resetTrail || !window.activeSharedFolderSession) {
    window.activeSharedFolderSession = {
      shareItem,
      breadcrumbs: [
        {
          label: shareItem.item_name,
          cloud_id: shareItem.cloud_id || "",
          remote_path: shareItem.remote_path || ""
        }
      ]
    };
  } else if (subLabel) {
    window.activeSharedFolderSession.breadcrumbs.push({
      label: subLabel,
      cloud_id: subCloudId || "",
      remote_path: subRemotePath || ""
    });
  }

  const dashView = document.getElementById("cloudly-dashboard-view");
  const explorerView = document.getElementById("file-manager-dashboard");
  if (dashView) dashView.style.display = "none";
  if (explorerView) explorerView.style.display = "flex";

  const grid = document.getElementById("main-explorer-grid");
  const pathDisplay = document.getElementById("current-folder-path-display");
  const backBtn = document.getElementById("back-folder-btn");
  if (!grid) return;

  if (backBtn) backBtn.style.display = "inline-flex";

  const trail = window.activeSharedFolderSession.breadcrumbs;
  if (pathDisplay) {
    const trailHtml = trail
      .map(
        (b, idx) =>
          `<span onclick="jumpSharedFolderBreadcrumb(${idx})" style="cursor:pointer;${
            idx === trail.length - 1 ? "color:var(--accent);font-weight:700;" : ""
          }">${escapeHtmlSafe(b.label)}</span>`
      )
      .join(` <i class="ri-arrow-right-s-line"></i> `);

    pathDisplay.innerHTML = `<span onclick="window.activeSharedFolderSession=null; openSharedCircleExplorer('all', '', 'Shared Files');" style="cursor:pointer;">👥 Shared Files</span> <i class="ri-arrow-right-s-line"></i> ${trailHtml}`;
  }

  grid.className = "file-grid empty-state";
  grid.style.display = "flex";
  grid.style.alignItems = "center";
  grid.style.justifyContent = "center";
  grid.innerHTML = `
    <div style="text-align:center;padding:28px;">
      <div class="vault-spinner" style="margin:0 auto 10px;"></div>
      <div style="font-size:13px;font-weight:700;color:var(--text-title);">Loading shared folder contents...</div>
    </div>`;

  try {
    const params = new URLSearchParams();
    if (subCloudId) params.set("cloud_id", subCloudId);
    if (subRemotePath) params.set("remote_path", subRemotePath);

    const res = await fetch(`/api/social/shared-folder/${encodeURIComponent(shareItem.share_id)}?${params.toString()}`);
    const data = await res.json();

    if (!res.ok || !data.success) {
      grid.innerHTML = `<div style="text-align:center;color:#ef4444;padding:24px;font-weight:700;">${escapeHtmlSafe(data.error || "Could not load shared folder")}</div>`;
      return;
    }

    const items = data.items || [];
    if (items.length === 0) {
      grid.innerHTML = `<div style="text-align:center;color:var(--text-sub);padding:28px;"><i class="ri-folder-open-line" style="font-size:40px;opacity:0.5;"></i><div style="font-weight:700;color:var(--text-title);margin-top:6px;">This shared folder is empty</div></div>`;
      return;
    }

    grid.className = "file-grid";
    grid.style.display = "";
    grid.innerHTML = items
      .map((child, idx) => {
        const isDir = child.type === "folder";
        const icon = isDir
          ? "ri-folder-3-fill"
          : child.file_type === "pdf"
          ? "ri-file-pdf-2-fill"
          : "ri-image-2-fill";
        const col = isDir ? "#FF8132" : child.file_type === "pdf" ? "#ef4444" : "#3b82f6";
        return `
        <div class="file-card" data-shared-child-idx="${idx}">
          <div class="file-thumbnail-zone" style="height:94px;display:flex;align-items:center;justify-content:center;">
            <i class="${icon}" style="font-size:42px;color:${col};"></i>
          </div>
          <div class="file-info" style="flex-direction:column;align-items:flex-start;gap:4px;">
            <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;">${escapeHtmlSafe(child.name)}</div>
            <div style="font-size:11px;color:var(--text-sub);">${isDir ? "Shared Subfolder" : (typeof formatFileSize === "function" ? formatFileSize(child.size) : "")}</div>
          </div>
        </div>`;
      })
      .join("");

    grid.querySelectorAll("[data-shared-child-idx]").forEach((cardEl) => {
      const idx = Number(cardEl.getAttribute("data-shared-child-idx"));
      const child = items[idx];
      cardEl.onclick = () => {
        if (child.type === "folder") {
          openSharedFolderInExplorer(
            shareItem,
            child.cloud_id || "",
            child.remote_path || "",
            false,
            child.name
          );
        } else if (typeof showIntegratedPreview === "function") {
          showIntegratedPreview(
            child.item_path || `${shareItem.item_name}/${child.name}`,
            child.file_type || "pdf",
            cardEl,
            "",
            child.cloud_id || shareItem.cloud_id || null,
            child.account_id || shareItem.account_id || null,
            shareItem.account_name || "Shared Vault",
            child.provider || shareItem.provider || "google",
            child.storage_id || shareItem.storage_id || null,
            child.remote_path || null
          );
        }
      };
    });
  } catch (e) {
    grid.innerHTML = `<div style="text-align:center;color:#ef4444;padding:24px;">Network error while loading shared folder.</div>`;
  }
}
window.openSharedFolderInExplorer = openSharedFolderInExplorer;

function jumpSharedFolderBreadcrumb(idx) {
  if (!window.activeSharedFolderSession) return;
  const { shareItem, breadcrumbs } = window.activeSharedFolderSession;
  const target = breadcrumbs[idx];
  if (!target) return;
  window.activeSharedFolderSession.breadcrumbs = breadcrumbs.slice(0, idx + 1);
  openSharedFolderInExplorer(shareItem, target.cloud_id, target.remote_path, false, null);
}
window.jumpSharedFolderBreadcrumb = jumpSharedFolderBreadcrumb;

document.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    if (typeof loadSocialCircleData === "function") {
      loadSocialCircleData();
    }
  }, 400);
});