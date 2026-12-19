// ========================================================================
// ☁️ PRINTSAFE CLOUD — CLOUD MANAGER, SYNC, NOTIFICATIONS & 2FA (cloud_admin.js)
// ========================================================================
let activeSessionsCount = 0;
let dashboardHtml5QrCode = null;
let cloudNavigationStack = [];
let activeBrowseAccount = null;
let accountFormState = { mode: "add", provider: "google", accountId: "" };
let pendingDeleteAccountId = null;
let editingRemoteStorageId = null;
let connectedRemoteStoragesList = [];
let isQrPairedDesktop = false;
window.activeWorkspaceTab = window.activeWorkspaceTab || "dashboard";

function isQrRestrictedSession() {
  return Boolean(
    typeof activeRestrictions !== "undefined" &&
    activeRestrictions &&
    activeRestrictions.is_restricted
  );
}

function setSidebarCloudLoadingState(isLoading) {
  ["google", "onedrive", "sftp"].forEach((provider) => {
    const countEl = document.getElementById(`sidebar-${provider}-count`);
    const drawerEl = document.getElementById(`sidebar-accounts-${provider}`);
    const groupEl = countEl?.closest(".sidebar-provider-group") || countEl?.closest(".rail-btn");

    if (countEl && isLoading) {
      countEl.innerHTML = `<span class="vault-spinner small" style="width:12px;height:12px;border-width:2px;display:inline-block;vertical-align:middle;"></span>`;
    }

    if (groupEl) {
      groupEl.style.pointerEvents = isLoading ? "none" : "auto";
      groupEl.style.opacity = isLoading ? "0.55" : "1";
    }
    if (drawerEl) {
      drawerEl.style.pointerEvents = isLoading ? "none" : "auto";
      drawerEl.style.opacity = isLoading ? "0.55" : "1";
    }
  });
}

// Ensures Upload/Scan FAB appears inside ALL mounted folders (Google Drive, OneDrive, SFTP/FTP)
function updateUploadButtonVisibility() {
  const fab = document.getElementById("floating-upload-fab");
  const label = document.getElementById("floating-upload-label");
  if (!fab) return;

  const isRestricted = isQrRestrictedSession();
  const isDashboardView = window.activeWorkspaceTab === "dashboard";
  const folderCtx = getActiveUploadFolderContext();

  if (!isRestricted && !isDashboardView && folderCtx && !folderCtx.is_expired) {
    fab.style.display = "inline-flex";
    if (label) {
      label.textContent = `Upload to ${folderCtx.name}`;
    }
  } else {
    fab.style.display = "none";
    if (typeof closeFloatingUploadMenu === "function") closeFloatingUploadMenu();
  }
}
window.updateUploadButtonVisibility = updateUploadButtonVisibility;

function maskEmailForPrivacy(email) {
  if (!email || !email.includes("@")) return email || "Connected Drive";
  const [name, domain] = email.split("@");
  return `${name.charAt(0)}***@${domain}`;
}

function getCloudAccountDisplayLabel(acc) {
  const custom = (acc.custom_name || "").trim();
  if (custom) return custom;
  const raw = (acc.email || acc.account_id || "Connected Drive").trim();
  if (isQrRestrictedSession() && activeRestrictions.mask_emails && raw.includes("@")) {
    return maskEmailForPrivacy(raw);
  }
  return raw;
}

function updateCombinedSidebarStorageBar() {
  const accs = Array.isArray(connectedAccountsList) ? connectedAccountsList : [];
  let totalUsed = 0;
  let totalCap = 0;
  accs.forEach((a) => {
    if (a.is_enabled !== false) {
      totalUsed += Number(a.used_bytes || 0);
      totalCap += Number(a.total_bytes || 0);
    }
  });

  const pct = totalCap > 0 ? Math.min(100, Math.round((totalUsed / totalCap) * 100)) : 0;
  const pctEl = document.getElementById("sidebar-combined-quota-pct");
  const fillEl = document.getElementById("sidebar-combined-quota-fill");
  const textEl = document.getElementById("sidebar-combined-quota-text");

  if (pctEl) pctEl.innerText = `${pct}%`;
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (textEl) {
    const usedStr = typeof formatFileSize === "function" ? formatFileSize(totalUsed) : `${totalUsed} B`;
    const capStr =
      totalCap > 0 && typeof formatCombinedCapacity === "function"
        ? formatCombinedCapacity(totalCap)
        : totalCap > 0 && typeof formatFileSize === "function"
        ? formatFileSize(totalCap)
        : "∞";
    textEl.innerText = `${usedStr} / ${capStr}`;
  }
}
window.updateCombinedSidebarStorageBar = updateCombinedSidebarStorageBar;

// ========================================================================
// 🚀 DASHBOARD BOOTSTRAP & USER HEADER HYDRATION (INSTANT <200ms BOOT)
// ========================================================================
const cloudPickerDirCache = {}; // Instant RAM cache for right-side cloud explorer

function hydrateHeaderUserIdentity(sess) {
  let cachedProfile = null;
  try {
    cachedProfile = JSON.parse(sessionStorage.getItem("ps_cached_user_profile") || "null");
  } catch (e) {}

  const rawName = (sess?.user_name || sess?.full_name || sess?.name || "").trim();
  const rawEmail = (sess?.user_email || sess?.email || "").trim();

  const isPlaceholder =
    (!rawName || rawName.toLowerCase() === "user") &&
    (!rawEmail || rawEmail.toLowerCase() === "user@printsafe.cloud");

  const displayName = !isPlaceholder
    ? (rawName || rawEmail || cachedProfile?.name || "User")
    : (cachedProfile?.name || rawName || "User");

  const displayEmail = !isPlaceholder
    ? (rawEmail || cachedProfile?.email || "user@printsafe.cloud")
    : (cachedProfile?.email || rawEmail || "user@printsafe.cloud");

  if (!isPlaceholder && (rawName || rawEmail)) {
    try {
      sessionStorage.setItem("ps_cached_user_profile", JSON.stringify({ name: displayName, email: displayEmail }));
    } catch (e) {}
  }

  const nameEl = document.getElementById("dropdown-user-name");
  const emailEl = document.getElementById("dropdown-user-email");
  const avatarEl = document.getElementById("header-user-avatar");

  if (nameEl) nameEl.innerText = displayName;
  if (emailEl) emailEl.innerText = displayEmail;
  if (avatarEl) {
    const initialSource = (rawName && rawName.toLowerCase() !== "user" ? rawName : displayName).trim();
    avatarEl.innerText = (initialSource || "U").charAt(0).toUpperCase();
  }
}

function expandAllSidebarDriveDrawersInQrMode() {
  if (!isQrRestrictedSession()) return;
  ["google", "onedrive", "sftp"].forEach((provider) => {
    const listEl = document.getElementById(`sidebar-accounts-${provider}`);
    const arrowEl = document.getElementById(`sidebar-arrow-${provider}`);
    if (listEl) {
      listEl.classList.add("expanded");
    }
    if (arrowEl) {
      arrowEl.className = "ri-arrow-up-s-line";
    }
  });
}

function applyActiveWorkspaceContainerVisibility() {
  const dashBox = document.getElementById("file-manager-dashboard");
  const overviewBox = document.getElementById("cloudly-dashboard-view");
  const dashNavBtn = document.getElementById("nav-dashboard-btn");
  const allVaultBtn = document.getElementById("nav-all-vault-btn");

  if (window.activeWorkspaceTab === "dashboard") {
    if (dashBox) dashBox.style.display = "none";
    if (overviewBox) overviewBox.style.display = "grid";
    if (dashNavBtn) dashNavBtn.classList.add("active");
    if (allVaultBtn) allVaultBtn.classList.remove("active");
  } else {
    if (overviewBox) overviewBox.style.display = "none";
    if (dashBox) dashBox.style.display = "flex";
    if (dashNavBtn) dashNavBtn.classList.remove("active");
  }
}

async function bootAuthenticatedDashboard() {
  try {
    // 0. Instant 0ms Hydration from sessionStorage before network roundtrip completes
    try {
      const cachedTreeRaw = sessionStorage.getItem("ps_cached_vault_tree");
      const cachedAccsRaw = sessionStorage.getItem("ps_cached_cloud_accounts");
      const cachedSftpRaw = sessionStorage.getItem("ps_cached_sftp_storages");
      hydrateHeaderUserIdentity({});
      if (cachedAccsRaw) {
        connectedAccountsList = JSON.parse(cachedAccsRaw) || [];
        updateCloudSummaryBadges();
        renderMultiCloudManagerUI();
      }
      if (cachedSftpRaw) {
        connectedRemoteStoragesList = JSON.parse(cachedSftpRaw) || [];
        renderSidebarAndModalSftpUI();
      }
      if (cachedTreeRaw) {
        globalVaultTree = JSON.parse(cachedTreeRaw) || [];
        if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
          renderCloudlyDashboardOverview();
        } else {
          setExplorerViewMode(currentViewMode);
        }
      }
    } catch (e) {}

    const sessRes = await fetch("/api/check-session?t=" + Date.now());
    if (!sessRes.ok) {
      window.location.replace("/");
      return;
    }
    const sess = await sessRes.json();
    if (!sess.authenticated) {
      window.location.replace("/");
      return;
    }

    if (typeof sess.latest_event_id === "number") lastSeenSyncEventId = sess.latest_event_id;
    if (sess.restrictions) activeRestrictions = sess.restrictions;
    if (sess.login_type) sessionLoginType = sess.login_type;
    if (sess.login_type === "qr_restricted" || sess.is_qr_session) {
      isQrPairedDesktop = true;
    }
    applyFeatureFlagsToUserUI(sess.features || {});
    hydrateHeaderUserIdentity(sess);

    const authBox = document.getElementById("auth-container");
    if (authBox) authBox.style.display = "none";

    // Show Help button in footer ONLY after authentication
    const footerHelpBtn = document.getElementById("footer-help-btn");
    if (footerHelpBtn) footerHelpBtn.style.display = "inline-flex";

    applyActiveWorkspaceContainerVisibility();

    applyLiveRestrictionsUI();
    initializeMobileScannerFeatures();
    startBackgroundSyncAndRestrictionMonitor();
    startCloudAutoRefreshLoop();

    // Show spinner ONLY on cold boot when no cached tree exists
    const gridEl = document.getElementById("main-explorer-grid");
    const hasCachedTree = Array.isArray(globalVaultTree) && globalVaultTree.length > 0;
    window.isVaultTreeLoading = !hasCachedTree;

    if (window.isVaultTreeLoading) {
      setSidebarCloudLoadingState(true);
      if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
        renderCloudlyDashboardOverview();
      }
      if (gridEl) {
        gridEl.style.display = "flex";
        gridEl.style.flex = "1";
        gridEl.style.alignItems = "center";
        gridEl.style.justifyContent = "center";
        gridEl.innerHTML = `
          <div class="stream-loader" style="max-width:380px;text-align:center;justify-content:center;">
            <div class="vault-spinner" style="width:34px;height:34px;"></div>
            <div style="font-size:14.5px;font-weight:700;color:var(--text-title);">Loading Your Secure Cloud &amp; Hosting Vault...</div>
            <div style="font-size:12px;color:var(--text-sub);text-align:center;">Fetching mounted folders from Google Drive, OneDrive, and remote SFTP/FTP storages.</div>
          </div>`;
      }
    }

    // Parallel fast local-DB fetch + non-blocking background cloud delta sync
    Promise.allSettled([
      loadPrintQueue(),
      Promise.all([loadConnectedCloudAccounts(), loadConnectedRemoteStorages(), typeof loadSocialCircleData === "function" ? loadSocialCircleData() : Promise.resolve()]).finally(() => {
        setSidebarCloudLoadingState(false);
        expandAllSidebarDriveDrawersInQrMode();
        if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
          renderCloudlyDashboardOverview();
        }
      }),
      refreshConnectedSessionsCount(),
      fetch("/fetch-vault-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: currentSessionId })
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          window.isVaultTreeLoading = false;
          if (data && Array.isArray(data.tree)) {
            globalVaultTree = data.tree;
            try { sessionStorage.setItem("ps_cached_vault_tree", JSON.stringify(globalVaultTree)); } catch (e) {}
            applyActiveWorkspaceContainerVisibility();
            if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
              renderCloudlyDashboardOverview();
            } else {
              setExplorerViewMode(currentViewMode);
            }
          } else if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
            renderCloudlyDashboardOverview();
          }
        })
        .catch(() => {
          window.isVaultTreeLoading = false;
          if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
            renderCloudlyDashboardOverview();
          }
        })
    ]).then(() => {
      // Silent background delta refresh from Google Drive / OneDrive
      fetch("/api/cloud/sync-all", { method: "POST" })
        .then((r) => (r.ok ? r.json() : null))
        .then((syncRes) => {
          if (syncRes && syncRes.updated > 0) {
            fetch("/fetch-vault-list", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ session_id: currentSessionId })
            })
              .then((r) => (r.ok ? r.json() : null))
              .then((freshData) => {
                if (freshData && Array.isArray(freshData.tree)) {
                  globalVaultTree = freshData.tree;
                  try { sessionStorage.setItem("ps_cached_vault_tree", JSON.stringify(globalVaultTree)); } catch (e) {}
                  applyActiveWorkspaceContainerVisibility();
                  if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
                    renderCloudlyDashboardOverview();
                  } else {
                    renderCurrentFolderLevel();
                  }
                }
              });
          }
        })
        .catch(() => {});
    });
  } catch (err) {
    setSidebarCloudLoadingState(false);
    window.isVaultTreeLoading = false;
    console.error("[DASHBOARD BOOT ERROR]:", err);
  }
}

// ========================================================================
// 🎛️ DYNAMIC FEATURE FLAG & QR RESTRICTION UI ENFORCERS
// ========================================================================
function applyFeatureFlagsToUserUI(features) {
  if (!features) return;
  const sftpNavGroup = document.getElementById("sidebar-accounts-sftp")?.closest(".sidebar-provider-group");
  const sftpSidebarBtn = document.querySelector("[onclick*='openRemoteStorageModal']");
  const sftpCard = document.getElementById("cloud-manager-sftp-card");
  if (sftpNavGroup) sftpNavGroup.style.display = features.hosting_sftp_ftp === false ? "none" : "";
  if (sftpSidebarBtn) sftpSidebarBtn.style.display = features.hosting_sftp_ftp === false ? "none" : "";
  if (sftpCard) sftpCard.style.display = features.hosting_sftp_ftp === false ? "none" : "";

  const printNav = document.querySelector("[onclick*='openPrintQueueView']");
  const printPill = document.getElementById("pill-print-queue");
  if (printNav) printNav.style.display = features.print_wishlist_queue === false ? "none" : "";
  if (printPill) printPill.style.display = features.print_wishlist_queue === false ? "none" : "";
}

function forceCloseRestrictedModalsAndDrawers() {
  const modalIdsToClose = [
    "cloud-sync-modal",
    "cloud-account-form-modal",
    "confirm-action-modal",
    "remote-storage-modal",
    "remote-storage-form-modal",
    "user-profile-modal",
    "connected-devices-modal",
    "mobile-dashboard-scanner-modal"
  ];

  modalIdsToClose.forEach((id) => {
    const el = document.getElementById(id);
    if (el && el.style.display !== "none") {
      el.style.display = "none";
    }
  });

  const pickerDrawer = document.getElementById("cloud-picker-drawer");
  if (pickerDrawer && pickerDrawer.classList.contains("open")) {
    pickerDrawer.classList.remove("open");
    activeBrowseAccount = null;
    cloudNavigationStack = [];
  }

  ["profile-menu-dropdown", "notification-popover-dropdown"].forEach((id) => {
    const dd = document.getElementById(id);
    if (dd) dd.style.display = "none";
  });

  const uploadMenu = document.getElementById("floating-upload-menu");
  if (uploadMenu) uploadMenu.classList.remove("open");

  if (typeof closeFloatingUploadMenu === "function") {
    closeFloatingUploadMenu();
  }
}

function applyLiveRestrictionsUI() {
  const isRestricted = isQrRestrictedSession();
  const disableProf = isRestricted && activeRestrictions.disable_profile;
  const allowPrint = !isRestricted || activeRestrictions.allow_print !== false;
  const hideQuota = isRestricted && activeRestrictions.hide_quota;
  const hideDashboard = isRestricted && activeRestrictions.hide_dashboard;
  const hideDeviceController = isRestricted || isQrPairedDesktop;

  const badge = document.getElementById("restricted-mode-indicator");
  if (badge) badge.style.display = isRestricted ? "inline-flex" : "none";

  // 1. Header connected-devices-pill hide/show (ALWAYS hidden on QR-paired desktops, even in Unrestricted Mode)
  document
    .querySelectorAll('#connected-devices-pill, .connected-devices-pill, [onclick*="openConnectedDevicesModal"]')
    .forEach((el) => {
      el.style.display = hideDeviceController ? "none" : "";
    });

  // 2. Notification Bell & Mobile Disconnect FAB hide/show
  const notifWrapper = document.querySelector(".notification-popover-wrapper");
  if (notifWrapper) notifWrapper.style.display = isRestricted ? "none" : "";

  const mobileDiscFab = document.getElementById("mobile-floating-disconnect-btn");
  if (mobileDiscFab && hideDeviceController) mobileDiscFab.style.display = "none";

  // 3. Sidebar Security & Devices section hide/show
  document
    .querySelectorAll(
      '#sidebar-security-section, .sidebar-security-group, [onclick*="togglePasswordModal"], [onclick*="openUserProfileModal"]'
    )
    .forEach((el) => {
      const section = el.closest(".sidebar-section, .rail-group") || el;
      section.style.display = isRestricted ? "none" : "";
    });

  // 4. Combined Storage Quota Bar
  const quotaBarEl =
    document.getElementById("sidebar-combined-quota-fill")?.closest(".sidebar-storage-card, .storage-quota-box, .sidebar-section") ||
    document.getElementById("sidebar-combined-quota-text")?.parentElement?.parentElement;
  if (quotaBarEl) quotaBarEl.style.display = hideQuota ? "none" : "";

  // 5. Dashboard Overview Tab
  const dashNavBtn = document.getElementById("nav-dashboard-btn");
  if (dashNavBtn) dashNavBtn.style.display = hideDashboard ? "none" : "";
  if (hideDashboard && window.activeWorkspaceTab === "dashboard") {
    const allVaultBtn = document.getElementById("nav-all-vault-btn");
    if (allVaultBtn) allVaultBtn.click();
  }

  // 6. Sub-restriction: Hide/Show People & Groups sidebar section & dashboard button
  const shouldHidePeopleGroups = Boolean(isRestricted && activeRestrictions.hide_social_sharing);

  document
    .querySelectorAll(
      '.master-only-nav, [onclick*="openSocial"], [onclick*="openShared"], [onclick*="Groups"], [onclick*="AddPeople"]'
    )
    .forEach((btn) => {
      const txt = (btn.innerText || "").toLowerCase();
      const onclickAttr = (btn.getAttribute("onclick") || "").toLowerCase();
      const isPeopleOrGroup =
        txt.includes("group") ||
        txt.includes("people") ||
        onclickAttr.includes("social") ||
        onclickAttr.includes("group") ||
        onclickAttr.includes("people");

      if (isPeopleOrGroup) {
        btn.style.display = shouldHidePeopleGroups ? "none" : "";
      } else {
        btn.style.display = isRestricted ? "none" : "";
      }
    });

  // Fallback: Directly scan sidebar nav items for exact "Groups" and "Add People" links
  const sidebarEl = document.querySelector("aside, .sidebar, .left-rail, .nav-sidebar");
  if (sidebarEl) {
    sidebarEl.querySelectorAll("button, a, .rail-btn, .nav-item").forEach((item) => {
      const label = (item.innerText || "").trim().toLowerCase();
      if (label === "groups" || label.startsWith("groups\n") || label === "add people" || label.startsWith("add people\n")) {
        item.style.display = shouldHidePeopleGroups ? "none" : "";
      }
    });

    // Hide/show the "PEOPLE & GROUPS" section header
    sidebarEl.querySelectorAll("*").forEach((el) => {
      if (el.children.length === 0 && (el.innerText || "").trim().toUpperCase() === "PEOPLE & GROUPS") {
        el.style.display = shouldHidePeopleGroups ? "none" : "";
      }
    });
  }

  // 7. Print Queue link hide if allow_print is OFF
  const printNav = document.querySelector("[onclick*='openPrintQueueView']");
  const printPill = document.getElementById("pill-print-queue");
  if (printNav) printNav.style.display = allowPrint ? "" : "none";
  if (printPill) printPill.style.display = allowPrint ? "" : "none";

  // 8. Keep connected drives & provider drawers visible under "All Vault Files" in QR mode
  ["google", "onedrive", "sftp"].forEach((provider) => {
    const countEl = document.getElementById(`sidebar-${provider}-count`);
    const drawerEl = document.getElementById(`sidebar-accounts-${provider}`);
    const groupEl = countEl?.closest(".sidebar-provider-group") || countEl?.closest(".rail-btn");
    if (groupEl) {
      groupEl.style.display = "";
      groupEl.style.pointerEvents = "auto";
      groupEl.style.opacity = "1";
    }
    if (drawerEl) {
      drawerEl.style.pointerEvents = "auto";
      drawerEl.style.opacity = "1";
    }
  });
  expandAllSidebarDriveDrawersInQrMode();

  // 9. Disable Profile Menu & Avatar
  const avatar = document.querySelector(".profile-avatar-pill");
  if (avatar) {
    avatar.style.opacity = disableProf ? "0.45" : "1";
    avatar.style.cursor = disableProf ? "not-allowed" : "pointer";
    avatar.style.pointerEvents = disableProf ? "none" : "auto";
  }
  if (disableProf) {
    const dropdown = document.getElementById("profile-menu-dropdown");
    if (dropdown) dropdown.style.display = "none";
  }

  // 10. Refresh Upload FAB & force-close sensitive modals/drawers
  updateUploadButtonVisibility();
  if (isRestricted) {
    forceCloseRestrictedModalsAndDrawers();
  }

  // 11. Live refresh sidebar account rows
  if (typeof updateCloudSummaryBadges === "function") updateCloudSummaryBadges();
  if (typeof renderSidebarAndModalSftpUI === "function") renderSidebarAndModalSftpUI();
}

// ========================================================================
// 🖥️ CONNECTED DESKTOP SESSIONS & LIVE SYNC MONITOR
// ========================================================================
function renderConnectedDevicesListHtml(listEl, sessions) {
  if (!listEl) return;
  if (!sessions || sessions.length === 0) {
    listEl.innerHTML = `<div style="text-align:center;padding:30px;color:var(--text-sub);font-size:13px;"><i class="ri-computer-line" style="font-size:36px;display:block;margin-bottom:8px;opacity:0.5;"></i>No active QR desktop sessions connected right now.</div>`;
    return;
  }

  listEl.innerHTML = sessions
    .map(
      (s) => `
    <div class="provider-section-card" style="margin-bottom:10px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:36px;height:36px;border-radius:var(--radius-btn);background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;font-size:18px;">
            <i class="ri-computer-line"></i>
          </div>
          <div>
            <div style="font-weight:700;font-size:13.5px;">${s.device_info} <span style="font-size:10px;background:rgba(34,197,94,0.15);color:#16a34a;padding:2px 7px;border-radius:8px;">Live QR Session</span></div>
            <div style="font-size:11px;color:var(--text-sub);margin-top:2px;">
              ID: ${s.session_id.substring(0, 12)}...
              &bull; <span style="color:var(--accent);font-weight:600;">
                <i class="ri-smartphone-line"></i> Connected by ${s.approved_by_device || "Mobile Device"}
              </span>
            </div>
          </div>
        </div>
        <button onclick="killSpecificDesktopSession('${s.session_id}')" class="btn-acc-action danger">
          <i class="ri-shut-down-line"></i> Logout Device
        </button>
      </div>

      <!-- MASTER TOGGLE: Restricted Mode -->
      <div style="border-top:1px solid var(--border);padding-top:10px;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;font-size:12.5px;">
        <div>
          <span style="font-weight:700;"><i class="ri-shield-keyhole-line" style="color:var(--accent);"></i> Restricted Mode</span>
          <div style="font-size:10.5px;color:var(--text-sub);">ON: Limited access &bull; OFF: Full access &amp; P2P drives</div>
        </div>
        <label class="switch-toggle">
          <input type="checkbox"
                 ${s.is_restricted ? "checked" : ""}
                 onchange="handleMasterRestrictToggle('${s.session_id}', this.checked)">
          <span class="slider"></span>
        </label>
      </div>

      <!-- SUB-RESTRICTIONS (Sirf Restricted Mode ON hone par dikhenge) -->
      <div id="qr-sub-restrictions-${s.session_id}"
           style="display:${s.is_restricted ? "flex" : "none"};flex-direction:column;gap:8px;font-size:12.5px;padding-left:12px;border-left:2px solid var(--accent);">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-eye-off-line" style="color:var(--accent);"></i> Mask Folder Names as <b>"xxxxx"</b></span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.mask_folders ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'mask_folders', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-user-forbid-line" style="color:var(--accent);"></i> Disable Profile &amp; Cloud Menu</span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.disable_profile ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'disable_profile', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-printer-line" style="color:var(--accent);"></i> Allow Vector Printing</span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.allow_print ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'allow_print', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-pie-chart-line" style="color:var(--accent);"></i> Hide Total Storage Quota Bar</span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.hide_quota ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'hide_quota', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-mail-lock-line" style="color:var(--accent);"></i> Mask Account Email Addresses</span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.mask_emails ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'mask_emails', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-dashboard-line" style="color:var(--accent);"></i> Hide Dashboard Overview Tab</span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.hide_dashboard ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'hide_dashboard', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-cloud-off-line" style="color:var(--accent);"></i> Hide Disabled / Expired Drives</span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.hide_inactive_drives ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'hide_inactive_drives', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span><i class="ri-team-line" style="color:var(--accent);"></i> Hide People &amp; Groups Sidebar</span>
          <label class="switch-toggle">
            <input type="checkbox" ${s.hide_social_sharing ? "checked" : ""} onchange="toggleRemoteSessionRule('${s.session_id}', 'hide_social_sharing', this.checked)">
            <span class="slider"></span>
          </label>
        </div>
      </div>
    </div>`
    )
    .join("");
}

async function refreshConnectedSessionsCount() {
  try {
    const res = await fetch("/api/connected-sessions?t=" + Date.now());
    if (!res.ok) return [];
    const data = await res.json();
    const sessions = data.sessions || [];
    activeSessionsCount = data.count || sessions.length;

    // Cache for instant 0ms modal open after page refresh
    try {
      sessionStorage.setItem("ps_cached_connected_sessions", JSON.stringify(sessions));
    } catch (e) {}

    const headerBadge = document.getElementById("header-connected-count");
    const mobileDiscFab = document.getElementById("mobile-floating-disconnect-btn");
    if (headerBadge) headerBadge.innerText = activeSessionsCount;
    if (mobileDiscFab) {
      const isMobile = window.innerWidth <= 768 || /Mobi|Android|iPhone/i.test(navigator.userAgent);
      mobileDiscFab.style.display = isMobile && activeSessionsCount > 0 && !isQrPairedDesktop ? "flex" : "none";
    }
    return sessions;
  } catch (e) {
    return [];
  }
}

async function openConnectedDevicesModal(show) {
  if (show && isQrPairedDesktop) {
    if (typeof showToast === "function") {
      showToast("Connected devices can only be managed from your primary mobile/master login.", "error");
    }
    return;
  }

  const modal = document.getElementById("connected-devices-modal");
  if (!modal) return;
  modal.style.display = show ? "flex" : "none";
  const dropdown = document.getElementById("profile-menu-dropdown");
  if (dropdown) dropdown.style.display = "none";
  if (!show) return;

  const listEl = document.getElementById("connected-devices-list");
  let hasCached = false;

  // 1. Instant render from sessionStorage cache
  try {
    const cachedRaw = sessionStorage.getItem("ps_cached_connected_sessions");
    if (cachedRaw) {
      const cachedSessions = JSON.parse(cachedRaw);
      if (Array.isArray(cachedSessions)) {
        renderConnectedDevicesListHtml(listEl, cachedSessions);
        hasCached = true;
      }
    }
  } catch (e) {}

  if (!hasCached && listEl) {
    listEl.innerHTML = `<div style="text-align:center;padding:20px;"><div class="vault-spinner" style="margin:0 auto;"></div></div>`;
  }

  // 2. Fresh network fetch in background & update DOM silently
  const freshSessions = await refreshConnectedSessionsCount();
  renderConnectedDevicesListHtml(listEl, freshSessions);
}

async function toggleRemoteSessionRule(sessionId, field, value) {
  try {
    await fetch("/api/session-restrictions/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, field, value })
    });
    showToast("Live restriction applied on desktop!", "info");
  } catch (e) {}
}

async function handleMasterRestrictToggle(sessionId, isRestricted) {
  const subBox = document.getElementById(`qr-sub-restrictions-${sessionId}`);
  if (subBox) {
    subBox.style.display = isRestricted ? "flex" : "none";
  }
  await toggleRemoteSessionRule(sessionId, "is_restricted", isRestricted);
  if (typeof showToast === "function") {
    showToast(
      isRestricted
        ? "Restricted Mode enabled on desktop."
        : "Full Access granted — P2P drives enabled!",
      isRestricted ? "info" : "success"
    );
  }
}
window.handleMasterRestrictToggle = handleMasterRestrictToggle;

function killSpecificDesktopSession(sessionId) {
  openSessionConfirmModal(
    "Disconnect Desktop?",
    "Are you sure you want to remotely logout this paired desktop session?",
    "Logout Device",
    async () => {
      try {
        await fetch("/terminate-desktop-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_id: sessionId })
        });
        showToast("Remote desktop device logged out!", "success");
        await openConnectedDevicesModal(true);
      } catch (e) {}
    }
  );
}

function disconnectAllConnectedDesktops() {
  openSessionConfirmModal(
    "Logout All Desktops?",
    "This will immediately terminate all connected QR desktop sessions.",
    "Disconnect All",
    async () => {
      try {
        await fetch("/terminate-desktop-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_id: "all" })
        });
        showToast("All connected desktop devices have been logged out!", "success");
        await refreshConnectedSessionsCount();
        openConnectedDevicesModal(false);
      } catch (e) {}
    }
  );
}

let _bgPollConsecutiveFailures = 0;

function startBackgroundSyncAndRestrictionMonitor() {
  if (backgroundSyncInterval) clearInterval(backgroundSyncInterval);
  backgroundSyncInterval = setInterval(async () => {
    if (document.hidden || _bgPollConsecutiveFailures >= 3) return;
    try {
      if (isQrPairedDesktop && currentSessionId) {
        const res = await fetch("/verify-private-scan/" + currentSessionId + "?t=" + Date.now());
        _bgPollConsecutiveFailures = 0;
        if (!res.ok) {
          if (isQrPairedDesktop) {
            sessionStorage.removeItem("active_vault_token");
            window.location.replace("/");
          }
          return;
        }
        const data = await res.json();
        if (!data.success || data.status === "terminated") {
          sessionStorage.removeItem("active_vault_token");
          fetch("/api/logout", { method: "POST" }).then(() => window.location.replace("/"));
          return;
        }
        if (data.user_name || data.user_email) {
          hydrateHeaderUserIdentity(data);
        }
        if (data.restrictions) {
          const restrictionsChanged = JSON.stringify(activeRestrictions) !== JSON.stringify(data.restrictions);
          activeRestrictions = data.restrictions;
          sessionLoginType = activeRestrictions.is_restricted ? "qr_restricted" : "user_account";
          applyLiveRestrictionsUI();
          if (restrictionsChanged) {
            renderCurrentFolderLevel();
          }
        }
        if (data.latest_event && data.latest_event.event_id) {
          handleIncomingSyncEvent(data.latest_event);
        }
      } else {
        const res = await fetch("/api/poll-events?t=" + Date.now());
        _bgPollConsecutiveFailures = 0;
        if (res.status === 403) {
          window.location.replace("/");
          return;
        }
        if (res.ok) {
          const data = await res.json();
          const newCount = Number(data.connected_count || 0);
          const countChanged = newCount !== activeSessionsCount;
          activeSessionsCount = newCount;

          const badge = document.getElementById("header-connected-count");
          if (badge) badge.innerText = activeSessionsCount;

          const mobileDiscFab = document.getElementById("mobile-floating-disconnect-btn");
          if (mobileDiscFab) {
            const isMobile = window.innerWidth <= 768 || /Mobi|Android|iPhone/i.test(navigator.userAgent);
            mobileDiscFab.style.display = isMobile && activeSessionsCount > 0 ? "flex" : "none";
          }

          const devicesModal = document.getElementById("connected-devices-modal");
          const isModalOpen = devicesModal && devicesModal.style.display === "flex" && !isQrPairedDesktop;

          if (isModalOpen) {
            const listEl = document.getElementById("connected-devices-list");
            const prevCached = sessionStorage.getItem("ps_cached_connected_sessions") || "";
            const freshSessions = await refreshConnectedSessionsCount();
            const nextCached = JSON.stringify(freshSessions || []);

            // Sirf tabhi DOM re-render karo jab koi toggle ya session sach mein change hua ho
            if (prevCached !== nextCached || countChanged) {
              renderConnectedDevicesListHtml(listEl, freshSessions);
            }
            if (countChanged && activeSessionsCount === 0 && typeof showToast === "function") {
              showToast("Desktop session logged out.", "info");
            }
          }

          const notifBadge = document.getElementById("header-notif-badge");
          if (notifBadge) {
            const unread = data.unread_notifications || 0;
            notifBadge.innerText = unread;
            notifBadge.style.display = unread > 0 ? "inline-block" : "none";
          }

          if (data.features) applyFeatureFlagsToUserUI(data.features);

          if (data.latest_event && data.latest_event.event_id) {
            handleIncomingSyncEvent(data.latest_event);
          }
        }
      }
    } catch (e) {
      _bgPollConsecutiveFailures++;
      if (_bgPollConsecutiveFailures >= 3 && backgroundSyncInterval) {
        clearInterval(backgroundSyncInterval);
        backgroundSyncInterval = null;
      }
    }
  }, 5000);
}

// ========================================================================
// 🔄 MANUAL REFRESH & REAL-TIME CLOUD DRIVE AUTO-SYNC ENGINE
// ========================================================================
let isCloudSyncInFlight = false;
let cloudAutoRefreshTimer = null;

async function syncCloudAndReloadExplorer(showFeedbackToast = false) {
  if (isCloudSyncInFlight) return;
  isCloudSyncInFlight = true;

  const iconEl = document.getElementById("explorer-refresh-icon");
  const btnEl = document.getElementById("explorer-refresh-btn");
  if (iconEl) iconEl.classList.add("ps-spin-anim");
  if (btnEl) btnEl.disabled = true;

  try {
    const syncRes = await fetch("/api/cloud/sync-all", { method: "POST" });
    const syncData = syncRes.ok ? await syncRes.json() : null;

    if (showFeedbackToast || (syncData && syncData.changed)) {
      const vaultRes = await fetch("/fetch-vault-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: currentSessionId })
      });

      if (vaultRes.ok) {
        const vData = await vaultRes.json();
        if (Array.isArray(vData.tree)) {
          globalVaultTree = vData.tree;
          try {
            sessionStorage.setItem("ps_cached_vault_tree", JSON.stringify(globalVaultTree));
          } catch (e) {}

          applyActiveWorkspaceContainerVisibility();
          if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
            renderCloudlyDashboardOverview();
          } else if (typeof renderCurrentFolderLevel === "function") {
            renderCurrentFolderLevel();
          }
          if (typeof updateUploadButtonVisibility === "function") {
            updateUploadButtonVisibility();
          }
        }
      }

      if (showFeedbackToast && typeof showToast === "function") {
        showToast("✅ Explorer synced with Cloud Drives!", "success");
      } else if (syncData && syncData.changed && typeof showToast === "function") {
        showToast("☁️ Cloud changes synced automatically!", "info");
      }
    }
  } catch (err) {
    _bgPollConsecutiveFailures++;
    if (_bgPollConsecutiveFailures >= 3 && cloudAutoRefreshTimer) {
      clearInterval(cloudAutoRefreshTimer);
      cloudAutoRefreshTimer = null;
    }
    if (showFeedbackToast && typeof showToast === "function") {
      showToast("Could not refresh cloud drives right now.", "error");
    }
  } finally {
    isCloudSyncInFlight = false;
    if (iconEl) iconEl.classList.remove("ps-spin-anim");
    if (btnEl) btnEl.disabled = false;
  }
}

function manualRefreshVaultExplorer() {
  syncCloudAndReloadExplorer(true);
}

function startCloudAutoRefreshLoop() {
  if (cloudAutoRefreshTimer) clearInterval(cloudAutoRefreshTimer);

  cloudAutoRefreshTimer = setInterval(() => {
    if (!document.hidden && document.visibilityState === "visible") {
      syncCloudAndReloadExplorer(false);
    }
  }, 30000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && document.visibilityState === "visible") {
      syncCloudAndReloadExplorer(false);
    }
  });
}

window.manualRefreshVaultExplorer = manualRefreshVaultExplorer;
window.syncCloudAndReloadExplorer = syncCloudAndReloadExplorer;

async function handleIncomingSyncEvent(ev) {
  if (lastSeenSyncEventId === null) {
    lastSeenSyncEventId = ev.event_id;
    return;
  }
  if (ev.event_id > lastSeenSyncEventId) {
    lastSeenSyncEventId = ev.event_id;

    // 1. Live Restriction Toggle Sync (Mobile <-> PC_2 <-> Other Direct Logins)
    if (ev.event_type === "restriction_update") {
      const devicesModal = document.getElementById("connected-devices-modal");
      if (devicesModal && devicesModal.style.display === "flex" && !isQrPairedDesktop) {
        const listEl = document.getElementById("connected-devices-list");
        const freshSessions = await refreshConnectedSessionsCount();
        renderConnectedDevicesListHtml(listEl, freshSessions);
      }
      return; // Vault tree reload karne ki zaroorat nahi
    }

    // 2. Normal File / Folder / Share Sync Events
    await loadPrintQueue();
    const vaultResponse = await fetch("/fetch-vault-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: currentSessionId })
    });
    if (vaultResponse.ok) {
      const vData = await vaultResponse.json();
      globalVaultTree = vData.tree || [];
      try { sessionStorage.setItem("ps_cached_vault_tree", JSON.stringify(globalVaultTree)); } catch (e) {}
      applyActiveWorkspaceContainerVisibility();
      if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
        renderCloudlyDashboardOverview();
      } else {
        renderCurrentFolderLevel();
      }
    }
    if (typeof loadSocialCircleData === "function") await loadSocialCircleData();
    showToast(`📲 Instant Sync: "${ev.filename}" (${ev.folder_path})`, "success");
  }
}

// ==================================================================================
// 🔔 NOTIFICATION CENTER POPOVER DROPDOWN (UNDER BELL ICON) & USER PROFILE SETTINGS
// ==================================================================================

async function toggleNotificationPopover(event) {
  if (event) event.stopPropagation();
  const popover = document.getElementById("notification-popover-dropdown");
  const profileDrop = document.getElementById("profile-menu-dropdown");
  if (profileDrop) profileDrop.style.display = "none";
  if (!popover) return;

  const isOpen = popover.style.display === "block";
  if (isOpen) {
    popover.style.display = "none";
    return;
  }

  popover.style.display = "block";
  const list = document.getElementById("notifications-list-container");
  if (list) {
    list.innerHTML = `<div style="text-align:center;color:var(--text-sub);padding:18px;font-size:12.5px;"><div class="vault-spinner small" style="margin:0 auto 6px;"></div>Loading...</div>`;
  }

  try {
    const res = await fetch("/api/notifications");
    if (res.ok && list) {
      const data = await res.json();
      const items = data.notifications || [];
      list.innerHTML = items.length
        ? items
            .map(
              (n) => `
          <div class="provider-section-card" style="padding:10px 12px;">
            <div style="font-weight:700;font-size:12.5px;color:var(--accent);">${n.title}</div>
            <div style="font-size:11.5px;color:var(--text-sub);margin-top:3px;line-height:1.45;">${n.message}</div>
          </div>`
            )
            .join("")
        : `<div style="text-align:center;color:var(--text-sub);padding:22px 12px;font-size:12.5px;"><i class="ri-notification-off-line" style="font-size:24px;display:block;margin-bottom:4px;opacity:0.5;"></i>No notifications yet.</div>`;

      await fetch("/api/notifications", { method: "POST" });
      const badge = document.getElementById("header-notif-badge");
      if (badge) badge.style.display = "none";
    }
  } catch (e) {}
}

async function markAllNotificationsRead(event) {
  if (event) event.stopPropagation();
  try {
    await fetch("/api/notifications", { method: "POST" });
    const badge = document.getElementById("header-notif-badge");
    if (badge) badge.style.display = "none";
    showToast("All notifications marked as read", "info");
  } catch (e) {}
}

document.addEventListener("click", (e) => {
  const popover = document.getElementById("notification-popover-dropdown");
  const wrapper = document.querySelector(".notification-popover-wrapper");
  if (popover && popover.style.display === "block" && wrapper && !wrapper.contains(e.target)) {
    popover.style.display = "none";
  }
});

// ========================================================================
// 📚 APPLICATION HELP CENTER MODAL CONTROLLERS
// ========================================================================
function openHelpCenterModal() {
  const modal = document.getElementById("help-center-modal");
  const profileDrop = document.getElementById("profile-menu-dropdown");
  if (profileDrop) profileDrop.style.display = "none";
  if (modal) modal.style.display = "flex";
}

function closeHelpCenterModal() {
  const modal = document.getElementById("help-center-modal");
  if (modal) modal.style.display = "none";
}

function selectHelpCategory(cat, btnEl) {
  document.querySelectorAll("#help-center-tabs .filter-pill").forEach((b) => b.classList.remove("active"));
  if (btnEl) btnEl.classList.add("active");
  const searchVal = (document.getElementById("help-center-search-input")?.value || "").toLowerCase().trim();
  document.querySelectorAll(".help-topic-card").forEach((card) => {
    const matchesCat = cat === "all" || card.dataset.category === cat;
    const matchesText = !searchVal || card.innerText.toLowerCase().includes(searchVal);
    card.style.display = matchesCat && matchesText ? "block" : "none";
  });
}

function filterHelpCenterTopics(query) {
  const q = (query || "").toLowerCase().trim();
  const activeTab = document.querySelector("#help-center-tabs .filter-pill.active");
  const activeCat = activeTab ? (activeTab.getAttribute("onclick")?.match(/'([^']+)'/)?.[1] || "all") : "all";
  document.querySelectorAll(".help-topic-card").forEach((card) => {
    const matchesCat = activeCat === "all" || card.dataset.category === activeCat;
    const matchesText = !q || card.innerText.toLowerCase().includes(q);
    card.style.display = matchesCat && matchesText ? "block" : "none";
  });
}

// ========================================================================
// 🔐 CHANGE ACCOUNT PASSWORD HANDLER
// ========================================================================
async function saveUserAccountPassword() {
  const current_password = (document.getElementById("user-curr-password-input")?.value || "").trim();
  const new_password = (document.getElementById("user-new-password-input")?.value || "").trim();
  const confirm_password = (document.getElementById("user-confirm-password-input")?.value || "").trim();

  if (new_password.length < 6) {
    showToast("New password must be at least 6 characters.", "error");
    return;
  }
  if (new_password !== confirm_password) {
    showToast("New password and confirm password do not match.", "error");
    return;
  }

  try {
    const res = await fetch("/api/user/security/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current_password, new_password, confirm_password })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || "Password updated!", "success");
      document.getElementById("user-curr-password-input").value = "";
      document.getElementById("user-new-password-input").value = "";
      document.getElementById("user-confirm-password-input").value = "";
    } else {
      showToast(data.error || "Failed to update password", "error");
    }
  } catch (e) {
    showToast("Network error updating password", "error");
  }
}

async function openUserProfileModal() {
  const modal = document.getElementById("user-profile-modal");
  const dropdown = document.getElementById("profile-menu-dropdown");
  if (dropdown) dropdown.style.display = "none";
  if (!modal) return;
  modal.style.display = "flex";
  try {
    const res = await fetch("/api/user/profile");
    if (res.ok) {
      const data = await res.json();
      const p = data.profile || {};
      document.getElementById("prof-email-readonly").value = p.email || "";
      document.getElementById("prof-full-name").value = p.full_name || "";
      document.getElementById("prof-phone").value = p.phone || "";
      document.getElementById("prof-bio").value = p.bio || "";
    }
  } catch (e) {}
}

async function saveUserProfileDetails() {
  const payload = {
    full_name: (document.getElementById("prof-full-name")?.value || "").trim(),
    phone: (document.getElementById("prof-phone")?.value || "").trim(),
    bio: (document.getElementById("prof-bio")?.value || "").trim()
  };
  try {
    const res = await fetch("/api/user/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, "success");
      document.getElementById("user-profile-modal").style.display = "none";
      const newName = payload.full_name || "User";
      const nameEl = document.getElementById("dropdown-user-name");
      const avatarEl = document.getElementById("header-user-avatar");
      if (nameEl) nameEl.innerText = newName;
      if (avatarEl) avatarEl.innerText = newName.charAt(0).toUpperCase();
      try {
        const curEmail = document.getElementById("dropdown-user-email")?.innerText || "user@printsafe.cloud";
        sessionStorage.setItem("ps_cached_user_profile", JSON.stringify({ name: newName, email: curEmail }));
      } catch (e) {}
    }
  } catch (e) {
    showToast("Failed to update profile", "error");
  }
}

// ========================================================================
// 📱 MOBILE CAMERA QR SCANNER
// ========================================================================
function initializeMobileScannerFeatures() {
  const floatingQrBtn = document.getElementById("mobile-floating-qr-btn");
  const isMobileLayout = window.innerWidth <= 768 || /Mobi|Android|iPhone/i.test(navigator.userAgent);
  if (floatingQrBtn) floatingQrBtn.style.display = isMobileLayout ? "flex" : "none";
  refreshConnectedSessionsCount();
}

window.addEventListener("resize", initializeMobileScannerFeatures);

function detectBrandFromModel(model) {
  const m = (model || "").toUpperCase().trim();
  if (!m) return "";
  if (m.startsWith("SM-") || m.startsWith("GT-")) return "Samsung";
  if (m.startsWith("GM") || m.startsWith("HD") || m.startsWith("KB") || m.startsWith("IN") || m.startsWith("LE") || m.startsWith("NE")) return "OnePlus";
  if (m.startsWith("CPH")) return "Oppo / OnePlus";
  if (m.startsWith("M2") || m.startsWith("220") || m.startsWith("230") || m.startsWith("231") || m.startsWith("240")) return "Xiaomi / Redmi / Poco";
  if (m.startsWith("RMX")) return "Realme";
  if (m.startsWith("V2") || m.startsWith("I2")) return "Vivo / iQOO";
  if (m.startsWith("XT")) return "Motorola";
  if (m.startsWith("PIXEL")) return "Google";
  if (m.startsWith("A06") || m.startsWith("A01")) return "Nothing";
  return "";
}

async function getExactDeviceName() {
  if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
    try {
      const info = await navigator.userAgentData.getHighEntropyValues(["model", "platform"]);
      if (info.model) {
        const brand = detectBrandFromModel(info.model);
        const label = brand && !info.model.toLowerCase().includes(brand.toLowerCase())
          ? `${brand} ${info.model}`
          : info.model;
        return info.platform ? `${label} (${info.platform})` : label;
      }
    } catch (e) {}
  }

  const ua = navigator.userAgent || "";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android Phone";
  return "Mobile Browser";
}

function openMobileScannerFromDashboard() {
  const modal = document.getElementById("mobile-dashboard-scanner-modal");
  if (!modal) return;
  modal.style.display = "flex";
  const statusEl = document.getElementById("mobile-dashboard-scanned-status");
  if (statusEl) statusEl.innerText = "Point camera at Desktop QR Code...";

  dashboardHtml5QrCode = new Html5Qrcode("mobile-dashboard-reader");
  dashboardHtml5QrCode
    .start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 230, height: 230 } },
      async (decodedText) => {
        if (statusEl) statusEl.innerText = "Authorizing Desktop in Restricted Mode...";
        await dashboardHtml5QrCode.stop();
        try {
          const deviceName = await getExactDeviceName();
          const res = await fetch("/verify-private-scan/" + decodedText, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ device_name: deviceName })
          });
          console.log("QR Scan Verification Response:", res);
          if (res.ok) {
            showToast("Desktop logged in (Restricted Read/Print Mode)!", "success");
            await refreshConnectedSessionsCount();
            modal.style.display = "none";
            openConnectedDevicesModal(true);
          } else {
            showToast("Expired or invalid QR code", "error");
            modal.style.display = "none";
          }
        } catch (e) {
          showToast("Network error", "error");
          modal.style.display = "none";
        }
      }
    )
    .catch(() => {
      if (statusEl) statusEl.innerText = "Camera permission denied!";
    });
}

function closeMobileScannerFromDashboard() {
  const modal = document.getElementById("mobile-dashboard-scanner-modal");
  if (dashboardHtml5QrCode && dashboardHtml5QrCode.isScanning) {
    dashboardHtml5QrCode.stop().then(() => {
      if (modal) modal.style.display = "none";
    });
  } else if (modal) {
    modal.style.display = "none";
  }
}

// ========================================================================
// ☁️ MULTI-ACCOUNT CLOUD DRIVE MANAGER (GOOGLE DRIVE, ONEDRIVE & SFTP/FTP)
// ========================================================================
async function loadConnectedCloudAccounts() {
  try {
    const res = await fetch("/api/cloud/accounts");
    if (!res.ok) return;
    const data = await res.json();
    if (data.user_profile && (data.user_profile.user_name || data.user_profile.user_email)) {
      hydrateHeaderUserIdentity(data.user_profile);
    }
    connectedAccountsList = data.accounts || [];
    try { sessionStorage.setItem("ps_cached_cloud_accounts", JSON.stringify(connectedAccountsList)); } catch (e) {}
    updateCloudSummaryBadges();
    renderMultiCloudManagerUI();
    updateUploadButtonVisibility();
    if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
      renderCloudlyDashboardOverview();
    }
  } catch (e) {}
}

function renderCloudPickerListItems(listContainer, items) {
  listContainer.innerHTML = items.length
    ? items
        .map((item) => {
          const safeName = item.name.replace(/'/g, "\\'");
          const isFolder = item.type === "folder";
          const isMounted = Boolean(item.is_mounted);
          const iconClass = isFolder
            ? "ri-folder-3-fill"
            : item.file_type === "pdf"
            ? "ri-file-pdf-2-fill"
            : "ri-image-2-fill";
          const iconColor = isFolder ? "#f59e0b" : "var(--accent)";

          return `
          <div style="display:flex; align-items:center; justify-content:space-between; padding:11px 16px; border-bottom:1px solid var(--border); gap:10px; transition:0.15s;">
            <div ${isFolder ? `onclick="enterCloudPickerFolder('${item.cloud_id}', '${safeName}')"` : ""} style="display:flex; align-items:center; gap:12px; overflow:hidden; flex:1; ${isFolder ? "cursor:pointer;" : ""}" title="${isFolder ? "Click to open folder" : item.name}">
              <i class="${iconClass}" style="color:${iconColor}; font-size:20px; flex-shrink:0;"></i>
              <div style="overflow:hidden;">
                <div style="font-size:13.5px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; display:flex; align-items:center; gap:6px;">
                  <span>${item.name}</span>
                  ${isFolder ? `<i class="ri-arrow-right-s-line" style="color:var(--text-sub); font-size:14px;"></i>` : ""}
                </div>
                <div style="font-size:10.5px; color:var(--text-sub);">${isFolder ? "Click folder name to browse inside" : formatFileSize(item.size)}</div>
              </div>
              ${isMounted ? `<span class="version-pill" style="background:var(--accent-soft); color:var(--accent); border-color:var(--accent);">Mounted</span>` : ""}
            </div>
            <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
              ${
                isMounted
                  ? `<button onclick="triggerCloudAssetUnmount('${safeName}', '${item.cloud_id}')" class="btn-acc-action danger"><i class="ri-link-unlink-m"></i> Unmount</button>`
                  : `<button onclick="triggerCloudAssetImport('${safeName}', '${item.cloud_id}', '${item.type}', this)" class="btn-acc-action primary"><i class="ri-add-circle-line"></i> Mount</button>`
              }
            </div>
          </div>`;
        })
        .join("")
    : `<div style="text-align:center; color:var(--text-sub); padding:40px; font-size:13px;"><i class="ri-folder-open-line" style="font-size:32px; display:block; margin-bottom:6px; opacity:0.5;"></i>This folder is empty.</div>`;
}

function toggleSidebarProviderDrawer(provider) {
  const listEl = document.getElementById(`sidebar-accounts-${provider}`);
  const arrowEl = document.getElementById(`sidebar-arrow-${provider}`);
  if (!listEl) return;
  const isExpanded = listEl.classList.toggle("expanded");
  if (arrowEl) arrowEl.className = isExpanded ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line";
}

function updateCloudSummaryBadges() {
  const gAccounts = connectedAccountsList.filter((a) => a.provider === "google");
  const oAccounts = connectedAccountsList.filter((a) => a.provider === "onedrive");
  const gCountEl = document.getElementById("sidebar-google-count");
  const oCountEl = document.getElementById("sidebar-onedrive-count");
  if (gCountEl) gCountEl.innerText = gAccounts.length;
  if (oCountEl) oCountEl.innerText = oAccounts.length;
  renderSidebarProviderTree("google", gAccounts);
  renderSidebarProviderTree("onedrive", oAccounts);
  updateCombinedSidebarStorageBar();
  expandAllSidebarDriveDrawersInQrMode();
}

// ========================================================================
// 🗂️ SIDEBAR CLOUD-WISE ACCOUNTS & ACCOUNT FILTERING
// ========================================================================
function renderSidebarProviderTree(provider, accounts) {
  const container = document.getElementById(`sidebar-accounts-${provider}`);
  if (!container) return;
  const isRestricted = isQrRestrictedSession();

  if (accounts.length === 0) {
    container.innerHTML = isRestricted
      ? `<div class="nested-acc-item" style="opacity:0.65;cursor:default;"><span>No accounts connected</span></div>`
      : `<div class="nested-acc-item" onclick="openCloudAccountFormModal('add', '${provider}')"><span><i class="ri-add-circle-line"></i> Connect Account</span></div>`;
    return;
  }

  const addAnotherHtml = isRestricted
    ? ""
    : `<div class="nested-acc-item" onclick="openCloudAccountFormModal('add', '${provider}')" style="color:var(--accent);margin-top:2px;cursor:pointer;"><span><i class="ri-add-line"></i> Add Another</span></div>`;

  const hideInactive = isRestricted && activeRestrictions.hide_inactive_drives;
  const visibleAccounts = hideInactive
    ? accounts.filter((acc) => Boolean(acc.is_enabled) && !acc.is_expired)
    : accounts;

  container.innerHTML =
    visibleAccounts
      .map((acc) => {
        const isEnabled = Boolean(acc.is_enabled);
        const statusClass = acc.is_expired ? "expired" : isEnabled ? "online" : "disabled";
        const label = getCloudAccountDisplayLabel(acc);
        const safeLabel = label.replace(/'/g, "\\'");
        const isActiveFilter = window.activeAccountFilterId === acc.account_id;

        const uBytes = Number(acc.used_bytes || 0);
        const tBytes = Number(acc.total_bytes || 0);
        const quotaSubHtml =
          uBytes > 0 || tBytes > 0
            ? `<div style="font-size:10px;opacity:0.75;margin-top:1px;">${formatFileSize(uBytes)} / ${tBytes > 0 ? formatFileSize(tBytes) : "∞"}</div>`
            : "";

        const actionBtnHtml =
          isRestricted || !isEnabled
            ? ""
            : acc.is_expired
            ? `<button onclick="startDirectOAuthReconnect('${provider}', '${safeLabel}')" style="background:none;border:none;color:#ef4444;cursor:pointer;padding:2px 4px;" title="Reconnect Expired Drive">
                 <i class="ri-plug-line" style="font-size:14px;"></i>
               </button>`
            : `<button onclick="openAccountPickerModal('${acc.account_id}', '${safeLabel}', '${provider}'); toggleMobileSidebar(false);" style="background:none;border:none;color:var(--accent);cursor:pointer;padding:2px 4px;" title="Browse & Mount Folders">
                 <i class="ri-folder-add-line" style="font-size:14px;"></i>
               </button>`;

        return `
      <div class="nested-acc-item ${isActiveFilter ? "active" : ""}" style="${isActiveFilter ? "background:var(--accent-soft);color:var(--accent);font-weight:700;" : ""}">
        <div onclick="filterVaultByAccount('${provider}', '${acc.account_id}', this); toggleMobileSidebar(false);" style="display:flex;align-items:center;gap:8px;overflow:hidden;flex:1;cursor:pointer;" title="Show mounted files from ${label}">
          <span class="nested-acc-dot ${statusClass}"></span>
          <div style="overflow:hidden;flex:1;${!isEnabled ? "opacity:0.65;" : ""}">
            <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${label}</div>
            ${quotaSubHtml}
          </div>
        </div>
        ${actionBtnHtml}
      </div>`;
      })
      .join("") + addAnotherHtml;
}

function openCloudDriveManager(show) {
  if (isQrRestrictedSession()) {
    showToast("Cloud Manager is locked in Restricted QR Mode", "error");
    return;
  }
  const modal = document.getElementById("cloud-sync-modal");
  if (modal) modal.style.display = show ? "flex" : "none";
  const dropdown = document.getElementById("profile-menu-dropdown");
  if (dropdown) dropdown.style.display = "none";
  if (show) {
    loadConnectedCloudAccounts();
    loadConnectedRemoteStorages();
  }
}

function renderMultiCloudManagerUI() {
  const container = document.getElementById("cloud-providers-list");
  if (!container) return;
  const providers = [
    { id: "google", name: "Google Drive", icon: "ri-google-fill", color: "#ea4335" },
    { id: "onedrive", name: "Microsoft OneDrive", icon: "ri-microsoft-fill", color: "#0078d4" }
  ];

  container.innerHTML = providers
    .map((p) => {
      const pAccounts = connectedAccountsList.filter((a) => a.provider === p.id);
      const accountsHtml =
        pAccounts.length === 0
          ? `<div style="font-size:12px;color:var(--text-sub);padding:8px 4px;">No accounts linked yet.</div>`
          : pAccounts
              .map((acc) => {
                const isEnabled = Boolean(acc.is_enabled);
                const label = getCloudAccountDisplayLabel(acc);
                const safeLabel = label.replace(/'/g, "\\'");
                const safeRawCustom = (acc.custom_name || "").replace(/'/g, "\\'");
                const subText = acc.email || acc.account_id;

                const browseBtnHtml = isEnabled
                  ? `<button onclick="openAccountPickerModal('${acc.account_id}', '${safeLabel}', '${acc.provider}')" class="btn-acc-action primary"><i class="ri-folder-open-line"></i> Browse</button>`
                  : "";

                return `
        <div class="cloud-acc-row">
          <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
            <label class="switch-toggle"><input type="checkbox" ${isEnabled ? "checked" : ""} onchange="toggleCloudAccountState('${acc.account_id}', this.checked)"><span class="slider"></span></label>
            <div style="overflow:hidden;${!isEnabled ? "opacity:0.65;" : ""}">
              <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${label}</div>
              <div style="font-size:11px;color:var(--text-sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${subText}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button onclick="openCloudAccountFormModal('rename', '${acc.provider}', '${acc.account_id}', '${safeRawCustom}')" class="btn-acc-action" title="Rename Drive Label"><i class="ri-edit-2-line"></i> Rename</button>
            ${browseBtnHtml}
            <button onclick="openDeleteAccountConfirmModal('${acc.account_id}', '${safeLabel}')" class="btn-acc-action danger" title="Disconnect"><i class="ri-delete-bin-line"></i></button>
          </div>
        </div>`;
              })
              .join("");

      return `
      <div class="provider-section-card">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <div style="font-weight:800;font-size:14.5px;color:${p.color};"><i class="${p.icon}"></i> ${p.name}</div>
          <button onclick="openCloudAccountFormModal('add', '${p.id}')" class="btn-add-account"><i class="ri-add-line"></i> Add Account</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">${accountsHtml}</div>
      </div>`;
    })
    .join("");
}

// ========================================================================
// ☁️ MODAL-BASED ADD & RENAME CLOUD ACCOUNT FLOW (NO JS PROMPT)
// ========================================================================
function openCloudAccountFormModal(mode, provider, accountId = "", currentCustomName = "") {
  accountFormState = { mode, provider, accountId };

  const modal = document.getElementById("cloud-account-form-modal");
  const titleEl = document.getElementById("cloud-account-form-title");
  const descEl = document.getElementById("cloud-account-form-desc");
  const inputEl = document.getElementById("cloud-account-custom-name-input");
  const submitBtn = document.getElementById("cloud-account-form-submit-btn");

  const providerLabel = provider === "google" ? "Google Drive" : "Microsoft OneDrive";

  if (mode === "rename") {
    if (titleEl) {
      titleEl.innerHTML = `<i class="ri-edit-2-line" style="color:var(--accent);"></i> Rename ${providerLabel} Label`;
    }
    if (descEl) {
      descEl.innerText = "Set a custom display label for this connected drive. Leave blank to restore its default account email/ID.";
    }
    if (inputEl) inputEl.value = currentCustomName || "";
    if (submitBtn) submitBtn.innerHTML = `<i class="ri-save-line"></i> Save Label`;
  } else {
    if (titleEl) {
      titleEl.innerHTML = `<i class="${provider === "google" ? "ri-google-fill" : "ri-microsoft-fill"}" style="color:var(--accent);"></i> Connect ${providerLabel}`;
    }
    if (descEl) {
      descEl.innerText = "Custom label is optional. If left blank, your connected drive's default email/ID will be displayed.";
    }
    if (inputEl) inputEl.value = "";
    if (submitBtn) submitBtn.innerHTML = `<i class="ri-external-link-line"></i> Connect Drive`;
  }

  if (modal) {
    modal.style.display = "flex";
    requestAnimationFrame(() => inputEl?.focus());
  }
}

function closeCloudAccountFormModal() {
  const modal = document.getElementById("cloud-account-form-modal");
  if (modal) modal.style.display = "none";
}

async function submitCloudAccountForm() {
  const customName = (document.getElementById("cloud-account-custom-name-input")?.value || "").trim();
  const { mode, provider, accountId } = accountFormState;
  closeCloudAccountFormModal();

  if (mode === "rename" && accountId) {
    try {
      const res = await fetch("/api/cloud/account/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_id: accountId,
          action: "rename",
          custom_name: customName
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast(customName ? `Drive renamed to "${customName}"` : "Restored default drive label", "success");
        await loadConnectedCloudAccounts();
        await bootAuthenticatedDashboard();
      } else {
        showToast(data.error || "Could not update drive label", "error");
      }
    } catch (e) {
      showToast("Network error updating label", "error");
    }
    return;
  }

  showToast(`Connecting to ${provider.toUpperCase()}... Please authorize in the popup window.`, "info");
  try {
    const res = await fetch(`/api/cloud/oauth-url/${provider}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ custom_name: customName })
    });
    const data = await res.json();
    if (data.auth_url) {
      const width = 500, height = 650;
      const left = window.screenX + (window.innerWidth - width) / 2;
      const top = window.screenY + (window.innerHeight - height) / 2;
      const authWindow = window.open(data.auth_url, "CloudOAuth", `width=${width},height=${height},left=${left},top=${top}`);

      const pollTimer = setInterval(async () => {
        if (!authWindow || authWindow.closed) {
          clearInterval(pollTimer);
          showToast("Verifying and syncing cloud accounts...", "info");
          await loadConnectedCloudAccounts();
          await bootAuthenticatedDashboard();
          showToast("Cloud account connected & synced successfully!", "success");
        }
      }, 1000);
    } else {
      showToast(data.error || "Could not generate auth URL", "error");
    }
  } catch (e) {
    showToast("Network error initiating cloud connection", "error");
  }
}

async function startDirectOAuthReconnect(provider, customName = "") {
  try {
    const res = await fetch(`/api/cloud/oauth-url/${provider}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ custom_name: customName })
    });
    const data = await res.json();
    if (data.auth_url) window.open(data.auth_url, "oauth-win", "width=600,height=680");
  } catch (e) {
    showToast("Could not initiate OAuth", "error");
  }
}

function openDeleteAccountConfirmModal(accountId, label) {
  pendingDeleteAccountId = accountId;
  const modal = document.getElementById("confirm-action-modal");
  const textEl = document.getElementById("confirm-action-message");
  if (textEl) textEl.innerText = `Remove cloud account "${label}" from your vault?`;
  if (modal) modal.style.display = "flex";
}

function closeDeleteAccountConfirmModal() {
  pendingDeleteAccountId = null;
  const modal = document.getElementById("confirm-action-modal");
  if (modal) modal.style.display = "none";
}

async function confirmDeleteCloudAccountExecution() {
  if (!pendingDeleteAccountId) return;
  const accId = pendingDeleteAccountId;
  closeDeleteAccountConfirmModal();
  try {
    await fetch("/api/cloud/account/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account_id: accId, action: "delete" })
    });
    showToast("Cloud account removed", "info");
    await loadConnectedCloudAccounts();
    await bootAuthenticatedDashboard();
  } catch (e) {}
}

async function toggleCloudAccountState(accountId, isEnabled) {
  // Optimistic local state update for instant dashboard card & sidebar sync
  if (Array.isArray(connectedAccountsList)) {
    connectedAccountsList = connectedAccountsList.map((a) =>
      a.account_id === accountId ? { ...a, is_enabled: isEnabled } : a
    );
    try { sessionStorage.setItem("ps_cached_cloud_accounts", JSON.stringify(connectedAccountsList)); } catch (e) {}
    updateCloudSummaryBadges();
    if (typeof renderCloudlyDashboardOverview === "function") {
      renderCloudlyDashboardOverview();
    }
  }

  try {
    await fetch("/api/cloud/account/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account_id: accountId, action: "toggle", is_enabled: isEnabled })
    });
    sessionStorage.removeItem("ps_cached_vault_tree");
    await loadConnectedCloudAccounts();
    await bootAuthenticatedDashboard();
  } catch (e) {}
}

// ========================================================================
// 📂 STANDALONE FULL-HEIGHT RIGHT-SIDE CLOUD & HOSTING EXPLORER DRAWER
// ========================================================================
function syncCloudPickerDrawerBounds() {
  const drawer = document.getElementById("cloud-picker-drawer");
  if (!drawer) return;
  const headerEl = document.querySelector(".top-header, header");
  const footerEl = document.querySelector(".global-footer, footer");
  const topPx = headerEl ? headerEl.getBoundingClientRect().height : 62;
  const bottomPx = footerEl ? footerEl.getBoundingClientRect().height : 38;
  drawer.style.top = `${topPx}px`;
  drawer.style.bottom = `${bottomPx}px`;
}

window.addEventListener("resize", syncCloudPickerDrawerBounds);

function openAccountPickerModal(accountId, accountName, provider) {
  openCloudDriveManager(false);
  closeRemoteStorageModal();
  activeBrowseAccount = { accountId, accountName, provider };
  cloudNavigationStack = [{ id: "root", name: accountName }];

  const drawer = document.getElementById("cloud-picker-drawer");
  const titleEl = document.getElementById("cloud-picker-title");

  if (titleEl) {
    const iconCls = provider === "google" ? "ri-google-fill" : provider === "sftp" ? "ri-server-line" : "ri-microsoft-fill";
    titleEl.innerHTML = `<i class="${iconCls}" style="color:var(--accent);"></i> ${accountName} Explorer`;
  }

  syncCloudPickerDrawerBounds();
  if (drawer) drawer.classList.add("open");

  fetchCloudPickerItems("root");
}

function closeCloudPickerModal() {
  const drawer = document.getElementById("cloud-picker-drawer");
  if (drawer) drawer.classList.remove("open");

  activeBrowseAccount = null;
  cloudNavigationStack = [];
}

function renderCloudPickerBreadcrumbs() {
  const bcEl = document.getElementById("cloud-picker-breadcrumbs");
  const backBtn = document.getElementById("cloud-picker-back-btn");
  if (!bcEl) return;

  bcEl.innerHTML = cloudNavigationStack
    .map(
      (step, idx) =>
        `<span onclick="jumpToCloudPickerBreadcrumb(${idx})" style="cursor:pointer; color:${idx === cloudNavigationStack.length - 1 ? "var(--accent)" : "var(--text-sub)"};">${step.name}</span>`
    )
    .join(` <i class="ri-arrow-right-s-line" style="color:var(--text-sub);"></i> `);

  if (backBtn) {
    backBtn.style.display = cloudNavigationStack.length > 1 ? "inline-flex" : "none";
  }
}

function jumpToCloudPickerBreadcrumb(idx) {
  if (idx < 0 || idx >= cloudNavigationStack.length) return;
  cloudNavigationStack = cloudNavigationStack.slice(0, idx + 1);
  const target = cloudNavigationStack[cloudNavigationStack.length - 1];
  fetchCloudPickerItems(target.id);
}

function navigateCloudPickerBack() {
  if (cloudNavigationStack.length > 1) {
    cloudNavigationStack.pop();
    const prev = cloudNavigationStack[cloudNavigationStack.length - 1];
    fetchCloudPickerItems(prev.id);
  }
}

function enterCloudPickerFolder(folderId, folderName) {
  cloudNavigationStack.push({ id: folderId, name: folderName });
  fetchCloudPickerItems(folderId);
}

async function fetchCloudPickerItems(folderId = "root", forceRefresh = false) {
  if (!activeBrowseAccount) return;
  renderCloudPickerBreadcrumbs();

  const listContainer = document.getElementById("cloud-picker-list");
  if (!listContainer) return;

  const cacheKey = `${activeBrowseAccount.accountId}:${folderId}`;
  if (!forceRefresh && cloudPickerDirCache[cacheKey]) {
    renderCloudPickerListItems(listContainer, cloudPickerDirCache[cacheKey]);
    return;
  }

  listContainer.innerHTML = `
    <div style="text-align:center; padding:50px 20px;">
      <div class="vault-spinner" style="margin:0 auto 12px auto;"></div>
      <div style="font-size:13px; font-weight:600; color:var(--text-sub);">Loading directory items...</div>
    </div>`;

  const endpoint =
    activeBrowseAccount.provider === "sftp"
      ? `/api/remote-storage/fetch/${activeBrowseAccount.accountId}`
      : `/api/cloud/fetch/${activeBrowseAccount.accountId}`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_id: folderId, force_refresh: forceRefresh })
    });
    const data = await response.json();
    if (data.authenticated && data.tree) {
      cloudPickerDirCache[cacheKey] = data.tree;
      renderCloudPickerListItems(listContainer, data.tree);
    }
  } catch (e) {
    listContainer.innerHTML = `<div style="text-align:center; color:#ef4444; padding:30px; font-size:13px;">Failed to load directory items.</div>`;
  }
}

async function triggerCloudAssetImport(name, cloudId, type, btnEl = null) {
  if (!activeBrowseAccount) return;
  const accId = activeBrowseAccount.accountId;
  const currentFolder = cloudNavigationStack[cloudNavigationStack.length - 1]?.id || "root";
  const cacheKey = `${accId}:${currentFolder}`;

  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = `<i class="ri-loader-4-line"></i> Mounting...`;
  }
  showToast(`Mounting "${name}"... Please wait.`, "info");

  try {
    const response = await fetch("/api/cloud/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        cloud_id: cloudId,
        type: type || "file",
        account_id: accId,
        provider: activeBrowseAccount.provider,
        account_name: activeBrowseAccount.accountName
      })
    });
    const result = await response.json();
    if (result.success) {
      if (Array.isArray(cloudPickerDirCache[cacheKey])) {
        cloudPickerDirCache[cacheKey] = cloudPickerDirCache[cacheKey].map((item) =>
          item.cloud_id === cloudId ? { ...item, is_mounted: true } : item
        );
        const listContainer = document.getElementById("cloud-picker-list");
        if (listContainer) renderCloudPickerListItems(listContainer, cloudPickerDirCache[cacheKey]);
      } else {
        delete cloudPickerDirCache[cacheKey];
        await fetchCloudPickerItems(currentFolder, true);
      }

      sessionStorage.removeItem("ps_cached_vault_tree");
      showToast(`"${name}" successfully mounted!`, "success");
      await bootAuthenticatedDashboard();
    } else {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = `<i class="ri-add-circle-line"></i> Mount`;
      }
      showToast(result.error || "Failed to mount folder", "error");
    }
  } catch (e) {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = `<i class="ri-add-circle-line"></i> Mount`;
    }
    showToast("Network error while mounting", "error");
  }
}

async function triggerCloudAssetUnmount(name, cloudId) {
  if (!activeBrowseAccount) return;
  const accId = activeBrowseAccount.accountId;
  const currentFolder = cloudNavigationStack[cloudNavigationStack.length - 1]?.id || "root";
  const cacheKey = `${accId}:${currentFolder}`;

  openSessionConfirmModal(
    "Unmount Cloud Folder?",
    `Are you sure you want to unmount "${name}" from your PrintSafe Vault? (Files remain safe on your Cloud Drive).`,
    "Yes, Unmount",
    async () => {
      showToast(`Unmounting "${name}"...`, "info");
      try {
        const response = await fetch("/api/cloud/unmount", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, cloud_id: cloudId })
        });
        const result = await response.json();
        if (result.success) {
          if (Array.isArray(cloudPickerDirCache[cacheKey])) {
            cloudPickerDirCache[cacheKey] = cloudPickerDirCache[cacheKey].map((item) =>
              item.cloud_id === cloudId ? { ...item, is_mounted: false } : item
            );
            const listContainer = document.getElementById("cloud-picker-list");
            if (listContainer) renderCloudPickerListItems(listContainer, cloudPickerDirCache[cacheKey]);
          } else {
            delete cloudPickerDirCache[cacheKey];
            await fetchCloudPickerItems(currentFolder, true);
          }

          sessionStorage.removeItem("ps_cached_vault_tree");
          showToast(result.message || `"${name}" unmounted!`, "info");
          await bootAuthenticatedDashboard();
        }
      } catch (e) {
        showToast("Network error while unmounting", "error");
      }
    }
  );
}

// ========================================================================
// 🛡️ 2FA AUTHENTICATOR APP & QUICK PIN SETTINGS JS
// ========================================================================
const _origTogglePasswordModal = togglePasswordModal;
togglePasswordModal = async function (show) {
  _origTogglePasswordModal(show);
  if (!show) return;
  try {
    const res = await fetch("/api/user/security/2fa/status");
    if (!res.ok) return;
    const data = await res.json();
    const badge = document.getElementById("totp-status-badge");
    const btnStart = document.getElementById("btn-start-2fa");
    const btnDisable = document.getElementById("btn-disable-2fa");
    if (badge) badge.innerText = data.totp_enabled ? "ENABLED" : "DISABLED";
    if (btnStart) btnStart.style.display = data.totp_enabled ? "none" : "inline-flex";
    if (btnDisable) btnDisable.style.display = data.totp_enabled ? "inline-flex" : "none";
  } catch (e) {}
};

async function start2FASetup() {
  try {
    const res = await fetch("/api/user/security/2fa/setup", { method: "POST" });
    const data = await res.json();
    if (data.success) {
      document.getElementById("totp-qr-img").src = data.qr_image;
      document.getElementById("totp-secret-code").innerText = data.secret;
      document.getElementById("totp-setup-area").style.display = "block";
    }
  } catch (e) {}
}

async function confirmEnable2FA() {
  const code = (document.getElementById("totp-verify-input")?.value || "").trim();
  try {
    const res = await fetch("/api/user/security/2fa/enable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, "success");
      document.getElementById("totp-setup-area").style.display = "none";
      togglePasswordModal(true);
    } else {
      showToast(data.error || "Invalid 2FA code", "error");
    }
  } catch (e) {}
}

async function disable2FA() {
  try {
    await fetch("/api/user/security/2fa/disable", { method: "POST" });
    showToast("2FA disabled", "info");
    togglePasswordModal(true);
  } catch (e) {}
}

async function saveUserQuickPin() {
  const pin = (document.getElementById("user-new-pin-input")?.value || "").trim();
  try {
    const res = await fetch("/api/user/security/pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin })
    });
    const data = await res.json();
    showToast(data.message || data.error, data.success ? "success" : "error");
  } catch (e) {}
}

// ========================================================================
// 🌐 HOSTING STORAGE (SSH/SFTP & FTP) — SIDEBAR, CLOUD MANAGER & CRUD
// ========================================================================
function renderSidebarAndModalSftpUI() {
  const list = Array.isArray(connectedRemoteStoragesList) ? connectedRemoteStoragesList : [];
  const isRestricted = isQrRestrictedSession();
  const hideInactive = isRestricted && activeRestrictions.hide_inactive_drives;
  const visibleList = hideInactive ? list.filter((s) => s.is_enabled !== false) : list;

  const countEl = document.getElementById("sidebar-sftp-count");
  if (countEl) countEl.innerText = visibleList.length;

  const sideContainer = document.getElementById("sidebar-accounts-sftp");
  if (sideContainer) {
    if (visibleList.length === 0) {
      sideContainer.innerHTML = isRestricted
        ? `<div class="nested-acc-item" style="opacity:0.65;cursor:default;"><span>No servers connected</span></div>`
        : `<div class="nested-acc-item" onclick="openHostingServerFormModal('add'); toggleMobileSidebar(false);"><span><i class="ri-add-circle-line"></i> Connect Server</span></div>`;
    } else {
      const addServerHtml = isRestricted
        ? ""
        : `<div class="nested-acc-item" onclick="openHostingServerFormModal('add'); toggleMobileSidebar(false);" style="color:var(--accent);margin-top:2px;cursor:pointer;"><span><i class="ri-add-line"></i> Add Server</span></div>`;

      sideContainer.innerHTML =
        visibleList
          .map((s) => {
            const isEnabled = s.is_enabled === undefined ? true : Boolean(s.is_enabled);
            const label = (s.label || s.host || "SFTP Server").trim();
            const safeLabel = label.replace(/'/g, "\\'");
            const isActiveFilter = window.activeAccountFilterId === s.storage_id;

            const browseBtnHtml =
              !isRestricted && isEnabled
                ? `<button onclick="openAccountPickerModal('${s.storage_id}', '${safeLabel}', 'sftp'); toggleMobileSidebar(false);" style="background:none;border:none;color:var(--accent);cursor:pointer;padding:2px 4px;" title="Browse Hosting Folders">
                     <i class="ri-folder-add-line" style="font-size:14px;"></i>
                   </button>`
                : "";

            return `
            <div class="nested-acc-item ${isActiveFilter ? "active" : ""}" style="${isActiveFilter ? "background:var(--accent-soft);color:var(--accent);font-weight:700;" : ""}">
              <div onclick="selectSidebarSftpServer('${s.storage_id}', this); toggleMobileSidebar(false);" style="display:flex;align-items:center;gap:8px;overflow:hidden;flex:1;cursor:pointer;" title="Show files from ${label} (${s.host})">
                <span class="nested-acc-dot ${isEnabled ? "online" : "disabled"}"></span>
                <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${!isEnabled ? "opacity:0.65;" : ""}">${label}</span>
              </div>
              ${browseBtnHtml}
            </div>`;
          })
          .join("") + addServerHtml;
    }
  }

  expandAllSidebarDriveDrawersInQrMode();

  const buildServerRowHtml = (s) => {
    const isEnabled = s.is_enabled === undefined ? true : Boolean(s.is_enabled);
    const proto = (s.protocol || "sftp").toUpperCase();
    const label = (s.label || s.host || "Hosting Server").trim();
    const safeLabel = label.replace(/'/g, "\\'");
    const encodedObj = encodeURIComponent(JSON.stringify(s));

    const browseBtnHtml = isEnabled
      ? `<button type="button" onclick="openAccountPickerModal('${s.storage_id}', '${safeLabel}', 'sftp')" class="btn-acc-action primary" title="Browse Server Folders"><i class="ri-folder-open-line"></i> Browse</button>`
      : "";

    return `
      <div class="cloud-acc-row">
        <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
          <label class="switch-toggle" title="${isEnabled ? "Disable Server" : "Enable Server"}">
            <input type="checkbox" ${isEnabled ? "checked" : ""} onchange="toggleHostingStorageState('${s.storage_id}', this.checked)">
            <span class="slider"></span>
          </label>
          <div style="overflow:hidden;${!isEnabled ? "opacity:0.65;" : ""}">
            <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:6px;">
              <span>${label}</span>
              <span class="version-pill" style="font-size:10px;">${proto}</span>
            </div>
            <div style="font-size:11px;color:var(--text-sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${s.username}@${s.host}:${s.port} (${s.base_path || "/"})</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <button type="button" onclick="openHostingServerFormModal('edit', '${s.storage_id}', '${encodedObj}')" class="btn-acc-action" title="Edit Server"><i class="ri-edit-2-line"></i> Edit</button>
          ${browseBtnHtml}
          <button type="button" onclick="removeHostingStorage('${s.storage_id}')" class="btn-acc-action danger" title="Remove Server"><i class="ri-delete-bin-line"></i></button>
        </div>
      </div>`;
  };

  const managerBox = document.getElementById("cloud-manager-sftp-list");
  if (managerBox) {
    managerBox.innerHTML =
      list.length === 0
        ? `<div style="font-size:12px;color:var(--text-sub);padding:8px 4px;">No SFTP/FTP servers connected yet.</div>`
        : list.map((s) => buildServerRowHtml(s)).join("");
  }

  const countPill = document.getElementById("rem-connected-count-pill");
  if (countPill) countPill.innerText = `${list.length} ${list.length === 1 ? "Server" : "Servers"}`;

  const modalListBox = document.getElementById("connected-remote-storages-list");
  if (modalListBox) {
    modalListBox.innerHTML =
      list.length === 0
        ? `<div style="font-size:12px;color:var(--text-sub);padding:8px 4px;">No hosting SFTP/FTP servers connected yet.</div>`
        : list.map((s) => buildServerRowHtml(s)).join("");
  }
}

function selectSidebarSftpServer(storageId, el) {
  window.activeAccountFilterId = storageId;
  document.querySelectorAll(".rail-btn, .nested-acc-item").forEach((node) => {
    node.classList.remove("active");
    if (node.classList.contains("nested-acc-item")) {
      node.style.background = "";
      node.style.color = "";
      node.style.fontWeight = "";
    }
  });

  const row = el ? el.closest(".nested-acc-item") : null;
  if (row) {
    row.classList.add("active");
    row.style.background = "var(--accent-soft)";
    row.style.color = "var(--accent)";
    row.style.fontWeight = "700";
  }

  if (typeof filterVaultByAccount === "function") {
    filterVaultByAccount("sftp", storageId, row || el);
  }
  renderSidebarAndModalSftpUI();
}
window.selectSidebarSftpServer = selectSidebarSftpServer;

function resetHostingStorageForm() {
  editingRemoteStorageId = null;
  if (document.getElementById("rem-protocol")) document.getElementById("rem-protocol").value = "sftp";
  if (document.getElementById("rem-label")) document.getElementById("rem-label").value = "";
  if (document.getElementById("rem-host")) document.getElementById("rem-host").value = "";
  if (document.getElementById("rem-port")) document.getElementById("rem-port").value = "22";
  if (document.getElementById("rem-user")) document.getElementById("rem-user").value = "";
  if (document.getElementById("rem-pass")) {
    document.getElementById("rem-pass").value = "";
    document.getElementById("rem-pass").placeholder = "Password";
  }
  if (document.getElementById("rem-path")) document.getElementById("rem-path").value = "/";

  const heading = document.getElementById("rem-form-heading");
  const desc = document.getElementById("rem-form-desc");
  const submitBtn = document.getElementById("rem-submit-btn");

  if (heading) heading.innerHTML = `<i class="ri-server-line" style="color:#38bdf8;"></i> Add Hosting Server`;
  if (desc) desc.innerText = "Enter your cPanel, VPS, or FTP server credentials to mount remote directories directly in your Vault.";
  if (submitBtn) submitBtn.innerHTML = `<i class="ri-plug-line"></i> Connect Server`;
}

function openHostingServerFormModal(mode = "add", storageId = "", encodedServerObj = null) {
  resetHostingStorageForm();
  const modal = document.getElementById("remote-storage-form-modal");
  if (!modal) return;

  if (mode === "edit" && storageId) {
    let target = null;
    if (encodedServerObj) {
      try { target = JSON.parse(decodeURIComponent(encodedServerObj)); } catch (e) {}
    }
    if (!target) {
      target = connectedRemoteStoragesList.find((item) => item.storage_id === storageId);
    }
    if (target) {
      editingRemoteStorageId = target.storage_id;
      document.getElementById("rem-protocol").value = target.protocol || "sftp";
      document.getElementById("rem-label").value = target.label || "";
      document.getElementById("rem-host").value = target.host || "";
      document.getElementById("rem-port").value = target.port || (target.protocol === "ftp" ? 21 : 22);
      document.getElementById("rem-user").value = target.username || "";
      document.getElementById("rem-pass").value = "";
      document.getElementById("rem-pass").placeholder = "Leave blank to keep existing password";
      document.getElementById("rem-path").value = target.base_path || "/";

      const heading = document.getElementById("rem-form-heading");
      const desc = document.getElementById("rem-form-desc");
      const submitBtn = document.getElementById("rem-submit-btn");
      if (heading) heading.innerHTML = `<i class="ri-edit-2-line" style="color:var(--accent);"></i> Edit Hosting Server`;
      if (desc) desc.innerText = "Update your server host, label, or remote directory path below.";
      if (submitBtn) submitBtn.innerHTML = `<i class="ri-save-line"></i> Save Changes`;
    }
  }

  modal.style.display = "flex";
  requestAnimationFrame(() => document.getElementById("rem-label")?.focus());
}
window.openHostingServerFormModal = openHostingServerFormModal;

function closeHostingServerFormModal() {
  resetHostingStorageForm();
  const modal = document.getElementById("remote-storage-form-modal");
  if (modal) modal.style.display = "none";
}
window.closeHostingServerFormModal = closeHostingServerFormModal;

function closeRemoteStorageModal() {
  const modal = document.getElementById("remote-storage-modal");
  if (modal) modal.style.display = "none";
}
window.closeRemoteStorageModal = closeRemoteStorageModal;

async function openRemoteStorageModal() {
  const modal = document.getElementById("remote-storage-modal");
  const dropdown = document.getElementById("profile-menu-dropdown");
  if (dropdown) dropdown.style.display = "none";
  if (!modal) return;
  modal.style.display = "flex";
  await loadConnectedRemoteStorages();
}

async function loadConnectedRemoteStorages() {
  try {
    const res = await fetch("/api/remote-storage");
    if (!res.ok) return;
    const data = await res.json();
    connectedRemoteStoragesList = data.storages || [];
    try { sessionStorage.setItem("ps_cached_sftp_storages", JSON.stringify(connectedRemoteStoragesList)); } catch (e) {}
    renderSidebarAndModalSftpUI();
    if (window.activeWorkspaceTab === "dashboard" && typeof renderCloudlyDashboardOverview === "function") {
      renderCloudlyDashboardOverview();
    }
  } catch (e) {}
}

async function toggleHostingStorageState(storageId, isEnabled) {
  try {
    const res = await fetch("/api/remote-storage", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storage_id: storageId, is_enabled: isEnabled })
    });
    const data = await res.json();
    if (data.success) {
      showToast(isEnabled ? "Hosting server enabled" : "Hosting server hidden from Vault", "info");
      sessionStorage.removeItem("ps_cached_vault_tree");
      await loadConnectedRemoteStorages();
      await bootAuthenticatedDashboard();
    } else {
      showToast(data.error || "Could not update server status", "error");
    }
  } catch (e) {
    showToast("Network error updating server state", "error");
  }
}

async function connectHostingStorage() {
  const isEditing = Boolean(editingRemoteStorageId);
  const payload = {
    storage_id: editingRemoteStorageId,
    protocol: document.getElementById("rem-protocol").value,
    label: document.getElementById("rem-label").value.trim(),
    host: document.getElementById("rem-host").value.trim(),
    port: document.getElementById("rem-port").value,
    username: document.getElementById("rem-user").value.trim(),
    password: document.getElementById("rem-pass").value,
    base_path: document.getElementById("rem-path").value.trim() || "/"
  };
  const method = isEditing ? "PUT" : "POST";
  showToast(isEditing ? "Saving server changes..." : "Testing SSH/FTP connection...", "info");
  try {
    const res = await fetch("/api/remote-storage", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      closeHostingServerFormModal();
      currentFolderNavigation = [];
      sessionStorage.removeItem("ps_cached_vault_tree");
      showToast(data.message || (isEditing ? "Server updated!" : "Server mounted!"), "success");
      await loadConnectedRemoteStorages();
      await bootAuthenticatedDashboard();
    } else {
      showToast(data.error || "Connection failed", "error");
    }
  } catch (e) {
    showToast("Network error", "error");
  }
}

async function removeHostingStorage(storageId) {
  openSessionConfirmModal(
    "Remove Hosting Storage?",
    "Are you sure you want to permanently remove this SFTP/FTP storage and its folders?",
    "Remove Permanently",
    async () => {
      try {
        const res = await fetch("/api/remote-storage", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ storage_id: storageId })
        });
        if (res.ok) {
          if (editingRemoteStorageId === storageId) closeHostingServerFormModal();
          currentFolderNavigation = [];
          globalVaultTree = globalVaultTree.filter((item) => item.storage_id !== storageId);
          sessionStorage.removeItem("ps_cached_vault_tree");
          closePreviewPane();
          renderCurrentFolderLevel();
          await loadConnectedRemoteStorages();
          await bootAuthenticatedDashboard();
          showToast("Hosting storage completely removed!", "success");
        }
      } catch (e) {
        showToast("Error removing hosting storage", "error");
      }
    }
  );
}

// ========================================================================
// ⚙️ AUTO-BOOT ON PAGE LOAD
// ========================================================================
document.addEventListener("DOMContentLoaded", async () => {
  initializeMobileScannerFeatures();
  try {
    const check = await fetch("/api/check-session");
    const status = await check.json();
    if (typeof status.latest_event_id === "number") lastSeenSyncEventId = status.latest_event_id;
    if (status.authenticated) {
      if (status.session_id) currentSessionId = status.session_id;
      sessionLoginType = status.login_type || "user_account";
      if (status.login_type === "qr_restricted" || status.is_qr_session) {
        isQrPairedDesktop = true;
      }
      if (status.restrictions) activeRestrictions = status.restrictions;
      await bootAuthenticatedDashboard();
    } else {
      const footerHelpBtn = document.getElementById("footer-help-btn");
      if (footerHelpBtn) footerHelpBtn.style.display = "none";
      window.location.replace("/");
    }
  } catch (e) {}
});

window.addEventListener("message", (event) => {
  if (event.data && event.data.status === "success") {
    showToast("Cloud account connected!", "success");
    loadConnectedCloudAccounts();
    bootAuthenticatedDashboard();
  }
});