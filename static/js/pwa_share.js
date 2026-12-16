// ========================================================================
// 📲 PRINTSAFE CLOUD — PWA INSTALLER & MOBILE SHARE-TARGET HANDLER
// ========================================================================
let deferredInstallPrompt = null;
let incomingShareModalActive = false;
let _incomingReadyFiles = [];

// Provider + Account + Picker State
let _allShareSourcesGrouped = {}; // { google: { meta, accounts: [] }, onedrive: ..., sftp: ..., digilocker: ... }
let _activeShareProviderKey = "";
let _sharePickerAccount = null; // { id, name, provider, base_path }
let _sharePickerStack = []; // [{ id, name }]
let _sharePickerLastFolders = [];
let _sharePickerViewMode = "list"; // "list" | "grid"
let _selectedShareDestination = null;

const SHARE_PROVIDER_CATALOG = {
  google: { label: "Google Drive", icon: "ri-google-fill", color: "#ea4335" },
  onedrive: { label: "OneDrive", icon: "ri-microsoft-fill", color: "#0078d4" },
  sftp: { label: "Hosting (SFTP/FTP)", icon: "ri-server-line", color: "#38bdf8" },
  digilocker: { label: "DigiLocker", icon: "ri-government-fill", color: "#10b981" },
  dropbox: { label: "Dropbox", icon: "ri-dropbox-fill", color: "#0061ff" },
  box: { label: "Box Cloud", icon: "ri-archive-drawer-fill", color: "#0061d5" }
};

function _escapeShareHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function _escapeShareJs(str) {
  return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

// 1. Register Root Service Worker
if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      if (reg) checkIncomingSharedFiles();
    } catch (err) {}
  });
}

// 2. Instant Boot Check on DOMContentLoaded
document.addEventListener("DOMContentLoaded", () => {
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  if (!isStandalone && isMobile) {
    document.querySelectorAll(".ps-pwa-install-btn").forEach((btn) => {
      btn.style.display = "inline-flex";
    });
  }

  checkIncomingSharedFiles();
});

// 3. Capture Browser "Install App" Prompt
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.querySelectorAll(".ps-pwa-install-btn").forEach((btn) => {
    btn.style.display = "inline-flex";
  });
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  document.querySelectorAll(".ps-pwa-install-btn").forEach((btn) => {
    btn.style.display = "none";
  });
  if (typeof showToast === "function") {
    showToast("PrintSafe Cloud installed on your device!", "success");
  }
});

async function triggerPwaInstall() {
  if (!deferredInstallPrompt) {
    if (typeof showToast === "function") {
      showToast("Open browser menu (⋮ or Share) → 'Install app' or 'Add to Home Screen'.", "info");
    }
    return;
  }
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  if (choice.outcome === "accepted") {
    deferredInstallPrompt = null;
  }
}
window.triggerPwaInstall = triggerPwaInstall;

// ========================================================================
// 📥 INSTANT INCOMING SHARE MODAL + ASYNC FILE HYDRATION
// ========================================================================
async function checkIncomingSharedFiles() {
  if (incomingShareModalActive) return;

  const hasQueryFlag = window.location.search.includes("shared_incoming");
  if (hasQueryFlag) {
    window.history.replaceState({}, document.title, window.location.pathname);
    incomingShareModalActive = true;
    openIncomingShareActionModal([], true);
  }

  let reconstructedFiles = [];

  // A. Check Service Worker Cache Storage first
  if ("caches" in window) {
    try {
      const cache = await caches.open("printsafe-shared-incoming");
      const metaResp = await cache.match("/_shared_meta.json");
      if (metaResp) {
        if (!incomingShareModalActive) {
          incomingShareModalActive = true;
          openIncomingShareActionModal([], true);
        }
        const meta = await metaResp.json();
        const filesMeta = meta.files || [];
        for (const fm of filesMeta) {
          const blobResp = await cache.match(fm.key);
          if (blobResp) {
            const blob = await blobResp.blob();
            reconstructedFiles.push(new File([blob], fm.name, { type: fm.type || blob.type }));
          }
        }
      }
    } catch (e) {}
  }

  // B. Fallback: Check Flask Server Pending Share Inbox
  if (reconstructedFiles.length === 0) {
    try {
      const res = await fetch("/api/share-target/pending?t=" + Date.now());
      if (res.ok) {
        const data = await res.json();
        if (data.batch_id && Array.isArray(data.files) && data.files.length > 0) {
          if (!incomingShareModalActive) {
            incomingShareModalActive = true;
            openIncomingShareActionModal([], true);
          }
          for (const fm of data.files) {
            const fileRes = await fetch(
              `/api/share-target/file/${encodeURIComponent(data.batch_id)}/${encodeURIComponent(fm.name)}`
            );
            if (fileRes.ok) {
              const blob = await fileRes.blob();
              reconstructedFiles.push(new File([blob], fm.name, { type: fm.type || blob.type }));
            }
          }
        }
      }
    } catch (e) {}
  }

  if (reconstructedFiles.length > 0) {
    _incomingReadyFiles = reconstructedFiles;
    await populateShareModalReadyState(reconstructedFiles);
  } else if (incomingShareModalActive) {
    await discardIncomingSharedFiles();
  }
}
window.checkIncomingSharedFiles = checkIncomingSharedFiles;

function openIncomingShareActionModal(files = [], isLoading = true) {
  const modal = document.getElementById("ps-incoming-share-modal");
  if (!modal) return;

  // Render loading spinner from <template id="tpl-ps-share-loading">
  const previewBox = document.getElementById("ps-share-files-preview-box");
  const loadingTpl = document.getElementById("tpl-ps-share-loading");
  if (previewBox && loadingTpl && isLoading) {
    previewBox.replaceChildren(loadingTpl.content.cloneNode(true));
  }

  // Reset People/Groups toggle & picker
  const circleToggle = document.getElementById("ps-share-with-circle-toggle");
  const circleBox = document.getElementById("ps-share-circle-targets-box");
  if (circleToggle) circleToggle.checked = false;
  if (circleBox) {
    circleBox.style.display = "none";
    circleBox.innerHTML = "";
  }

  // Hide Save button until file & connected sources finish loading
  const saveBtn = document.getElementById("ps-confirm-share-upload-btn");
  if (saveBtn) {
    saveBtn.disabled = false;
    saveBtn.innerHTML = `<i class="ri-upload-cloud-2-line"></i> Save to Vault`;
    saveBtn.style.display = isLoading ? "none" : "inline-flex";
  }

  modal.style.display = "flex";
}

async function populateShareModalReadyState(files) {
  // Clone <template id="tpl-ps-share-file-row"> for each received file
  const previewBox = document.getElementById("ps-share-files-preview-box");
  const rowTpl = document.getElementById("tpl-ps-share-file-row");
  if (previewBox && rowTpl) {
    const fragment = document.createDocumentFragment();
    files.forEach((f) => {
      const clone = rowTpl.content.cloneNode(true);
      const iconEl = clone.querySelector('[data-slot="icon"]');
      const nameEl = clone.querySelector('[data-slot="name"]');
      const sizeEl = clone.querySelector('[data-slot="size"]');

      if (iconEl) {
        iconEl.className = f.type === "application/pdf" ? "ri-file-pdf-2-fill" : "ri-image-2-fill";
      }
      if (nameEl) nameEl.textContent = f.name;
      if (sizeEl) sizeEl.textContent = `${(f.size / 1024).toFixed(1)} KB`;
      fragment.appendChild(clone);
    });
    previewBox.replaceChildren(fragment);
  }

  // Load all connected Cloud Accounts (Google, OneDrive, DigiLocker, etc.) + SFTP/FTP Storages
  let cloudAccs = Array.isArray(window.connectedAccountsList) && window.connectedAccountsList.length
    ? window.connectedAccountsList
    : [];
  let sftpList = Array.isArray(window.connectedRemoteStoragesList) && window.connectedRemoteStoragesList.length
    ? window.connectedRemoteStoragesList
    : [];

  if (cloudAccs.length === 0) {
    try {
      const r = await fetch("/api/cloud/accounts");
      if (r.ok) {
        const d = await r.json();
        cloudAccs = d.accounts || [];
      }
    } catch (e) {}
  }

  if (sftpList.length === 0) {
    try {
      const r = await fetch("/api/remote-storage");
      if (r.ok) {
        const d = await r.json();
        sftpList = d.storages || [];
      }
    } catch (e) {}
  }

  // Group accounts dynamically by provider key
  _allShareSourcesGrouped = {};

  cloudAccs
    .filter((a) => a.is_enabled !== false && !a.is_expired)
    .forEach((a) => {
      const pKey = (a.provider || "google").toLowerCase();
      if (!_allShareSourcesGrouped[pKey]) {
        const catalogInfo = SHARE_PROVIDER_CATALOG[pKey] || {
          label: pKey.charAt(0).toUpperCase() + pKey.slice(1),
          icon: "ri-cloud-fill",
          color: "var(--accent)"
        };
        _allShareSourcesGrouped[pKey] = { meta: catalogInfo, accounts: [] };
      }
      _allShareSourcesGrouped[pKey].accounts.push({
        id: a.account_id,
        name: (a.custom_name || a.email || a.account_id).trim(),
        sub: a.email || a.account_id,
        provider: pKey,
        base_path: "root"
      });
    });

  sftpList
    .filter((s) => s.is_enabled !== false)
    .forEach((s) => {
      const pKey = "sftp";
      if (!_allShareSourcesGrouped[pKey]) {
        _allShareSourcesGrouped[pKey] = {
          meta: SHARE_PROVIDER_CATALOG.sftp,
          accounts: []
        };
      }
      _allShareSourcesGrouped[pKey].accounts.push({
        id: s.storage_id,
        name: (s.label || s.host || "Hosting Server").trim(),
        sub: `${(s.protocol || "sftp").toUpperCase()} • ${s.host}`,
        provider: "sftp",
        base_path: s.base_path || "/"
      });
    });

  renderShareProviderHorizontalStrip();

  // Reveal Save button now that files & sources are loaded
  const saveBtn = document.getElementById("ps-confirm-share-upload-btn");
  if (saveBtn) saveBtn.style.display = "inline-flex";
}

// ========================================================================
// 🧭 HORIZONTAL SOURCE STRIP -> HORIZONTAL ACCOUNTS STRIP -> FOLDER PICKER
// ========================================================================
function renderShareProviderHorizontalStrip() {
  const stripEl = document.getElementById("ps-share-provider-strip");
  const accWrapper = document.getElementById("ps-share-account-strip-wrapper");
  const pickerBox = document.getElementById("ps-share-drive-picker-box");
  if (!stripEl) return;

  const providerKeys = Object.keys(_allShareSourcesGrouped);
  if (providerKeys.length === 0) {
    stripEl.innerHTML = `<div style="font-size:12px;color:var(--text-sub);padding:8px;">No connected drives found. Please connect a drive first.</div>`;
    if (accWrapper) accWrapper.style.display = "none";
    if (pickerBox) pickerBox.style.display = "none";
    return;
  }

  if (!_activeShareProviderKey || !_allShareSourcesGrouped[_activeShareProviderKey]) {
    _activeShareProviderKey = providerKeys[0];
  }

  stripEl.innerHTML = providerKeys
    .map((pKey) => {
      const grp = _allShareSourcesGrouped[pKey];
      const isSelected = pKey === _activeShareProviderKey;
      return `
        <button type="button" onclick="selectShareSourceProvider('${_escapeShareJs(pKey)}')"
          style="flex-shrink:0;display:inline-flex;align-items:center;gap:7px;padding:8px 12px;border-radius:11px;border:1.5px solid ${
            isSelected ? "var(--accent)" : "var(--border)"
          };background:${isSelected ? "var(--accent-soft)" : "var(--bg-app)"};color:${
        isSelected ? "var(--accent)" : "var(--text-title)"
      };font-family:inherit;font-size:12.5px;font-weight:700;cursor:pointer;transition:0.15s;">
          <i class="${grp.meta.icon}" style="color:${grp.meta.color};font-size:16px;"></i>
          <span>${_escapeShareHtml(grp.meta.label)}</span>
          <span class="queue-count-badge" style="font-size:10px;padding:1px 6px;">${grp.accounts.length}</span>
        </button>`;
    })
    .join("");

  renderShareAccountsHorizontalStrip(_activeShareProviderKey);
}

function selectShareSourceProvider(pKey) {
  _activeShareProviderKey = pKey;
  renderShareProviderHorizontalStrip();
}
window.selectShareSourceProvider = selectShareSourceProvider;

function renderShareAccountsHorizontalStrip(pKey) {
  const accWrapper = document.getElementById("ps-share-account-strip-wrapper");
  const accStrip = document.getElementById("ps-share-account-strip");
  if (!accWrapper || !accStrip) return;

  const grp = _allShareSourcesGrouped[pKey];
  if (!grp || grp.accounts.length === 0) {
    accWrapper.style.display = "none";
    return;
  }

  accWrapper.style.display = "block";

  if (!_sharePickerAccount || _sharePickerAccount.provider !== pKey) {
    _sharePickerAccount = grp.accounts[0];
  }

  accStrip.innerHTML = grp.accounts
    .map((acc) => {
      const isSelected = _sharePickerAccount && _sharePickerAccount.id === acc.id;
      return `
        <button type="button" onclick="selectShareConnectedAccount('${_escapeShareJs(pKey)}', '${_escapeShareJs(acc.id)}')"
          style="flex-shrink:0;display:inline-flex;align-items:center;gap:7px;padding:7px 11px;border-radius:10px;border:1.5px solid ${
            isSelected ? "var(--accent)" : "var(--border)"
          };background:${isSelected ? "var(--surface-card)" : "var(--bg-app)"};color:${
        isSelected ? "var(--accent)" : "var(--text-title)"
      };font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;max-width:210px;transition:0.15s;">
          <span style="width:7px;height:7px;border-radius:50%;background:#22c55e;flex-shrink:0;"></span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_escapeShareHtml(acc.name)}</span>
        </button>`;
    })
    .join("");

  const startId = _sharePickerAccount.provider === "sftp" ? (_sharePickerAccount.base_path || "/") : "root";
  _sharePickerStack = [{ id: startId, name: _sharePickerAccount.name }];
  _selectedShareDestination = {
    folder_path: "",
    cloud_folder_id: startId,
    account_id: _sharePickerAccount.provider === "sftp" ? "" : _sharePickerAccount.id,
    provider: _sharePickerAccount.provider,
    storage_id: _sharePickerAccount.provider === "sftp" ? _sharePickerAccount.id : "",
    remote_dir: _sharePickerAccount.provider === "sftp" ? startId : "",
    label: `${_sharePickerAccount.name} (Root)`
  };

  const pickerBox = document.getElementById("ps-share-drive-picker-box");
  if (pickerBox) pickerBox.style.display = "block";
  fetchSharePickerSubfolders(startId);
}

function selectShareConnectedAccount(pKey, accountId) {
  const grp = _allShareSourcesGrouped[pKey];
  if (!grp) return;
  const found = grp.accounts.find((a) => a.id === accountId);
  if (found) {
    _sharePickerAccount = found;
    renderShareAccountsHorizontalStrip(pKey);
  }
}
window.selectShareConnectedAccount = selectShareConnectedAccount;

// ========================================================================
// 📂 FOLDER PICKER (MOUNTED BADGES + LIST / GRID VIEW TOGGLE)
// ========================================================================
function setSharePickerViewMode(mode) {
  _sharePickerViewMode = mode === "grid" ? "grid" : "list";
  const listBtn = document.getElementById("ps-share-view-list-btn");
  const gridBtn = document.getElementById("ps-share-view-grid-btn");
  if (listBtn) listBtn.classList.toggle("active", _sharePickerViewMode === "list");
  if (gridBtn) gridBtn.classList.toggle("active", _sharePickerViewMode === "grid");
  renderSharePickerFolderItems(_sharePickerLastFolders);
}
window.setSharePickerViewMode = setSharePickerViewMode;

function isFolderAlreadyMountedInVault(folderObj) {
  if (folderObj.is_mounted) return true;
  const tree = Array.isArray(window.globalVaultTree) ? window.globalVaultTree : [];
  const fCloudId = folderObj.cloud_id || "";
  const fRemotePath = folderObj.remote_path || "";
  return tree.some(
    (item) =>
      item.type === "folder" &&
      ((fCloudId && item.cloud_id === fCloudId) ||
        (fRemotePath && item.remote_path === fRemotePath && item.storage_id === _sharePickerAccount?.id))
  );
}

function renderSharePickerFolderItems(folders) {
  const listEl = document.getElementById("ps-share-picker-folder-list");
  if (!listEl) return;

  if (!folders || folders.length === 0) {
    listEl.style.display = "block";
    listEl.style.padding = "0";
    listEl.innerHTML = `<div style="padding:14px;text-align:center;font-size:11.5px;color:var(--text-sub);">No subfolders here — file will save in this folder.</div>`;
    return;
  }

  if (_sharePickerViewMode === "grid") {
    listEl.style.display = "grid";
    listEl.style.gridTemplateColumns = "repeat(2, minmax(0, 1fr))";
    listEl.style.gap = "8px";
    listEl.style.padding = "8px";

    listEl.innerHTML = folders
      .map((f) => {
        const targetId = _sharePickerAccount.provider === "sftp" ? (f.remote_path || f.cloud_id) : f.cloud_id;
        const mounted = isFolderAlreadyMountedInVault(f);
        const mountedBadge = mounted
          ? `<span class="version-pill" style="font-size:9.5px;padding:1px 6px;background:var(--accent-soft);color:var(--accent);border-color:var(--accent);">Mounted</span>`
          : "";
        return `
          <div onclick="enterSharePickerFolder('${_escapeShareJs(targetId)}', '${_escapeShareJs(f.name)}')"
               style="display:flex;flex-direction:column;justify-content:space-between;gap:6px;padding:10px;border-radius:10px;background:var(--surface-card);border:1px solid var(--border);cursor:pointer;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
              <i class="ri-folder-3-fill" style="color:#f59e0b;font-size:22px;"></i>
              ${mountedBadge}
            </div>
            <div style="font-size:12px;font-weight:700;color:var(--text-title);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${_escapeShareHtml(f.name)}
            </div>
          </div>`;
      })
      .join("");
  } else {
    listEl.style.display = "block";
    listEl.style.padding = "0";

    listEl.innerHTML = folders
      .map((f) => {
        const targetId = _sharePickerAccount.provider === "sftp" ? (f.remote_path || f.cloud_id) : f.cloud_id;
        const mounted = isFolderAlreadyMountedInVault(f);
        const mountedBadge = mounted
          ? `<span class="version-pill" style="font-size:9.5px;padding:1px 6px;background:var(--accent-soft);color:var(--accent);border-color:var(--accent);flex-shrink:0;">Mounted</span>`
          : "";
        return `
          <div onclick="enterSharePickerFolder('${_escapeShareJs(targetId)}', '${_escapeShareJs(f.name)}')"
               style="display:flex;align-items:center;justify-content:space-between;padding:9px 10px;border-bottom:1px solid var(--border);cursor:pointer;font-size:12.5px;gap:8px;">
            <span style="display:flex;align-items:center;gap:8px;overflow:hidden;flex:1;">
              <i class="ri-folder-3-fill" style="color:#f59e0b;font-size:16px;flex-shrink:0;"></i>
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;">${_escapeShareHtml(f.name)}</span>
            </span>
            <span style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              ${mountedBadge}
              <i class="ri-arrow-right-s-line" style="color:var(--text-sub);"></i>
            </span>
          </div>`;
      })
      .join("");
  }
}

function renderSharePickerHeader() {
  const bcEl = document.getElementById("ps-share-picker-breadcrumbs");
  const backBtn = document.getElementById("ps-share-picker-back-btn");
  const targetPill = document.getElementById("ps-share-selected-target-pill");

  if (bcEl) {
    bcEl.innerHTML = _sharePickerStack
      .map(
        (step, idx) =>
          `<span onclick="jumpSharePickerBreadcrumb(${idx})" style="cursor:pointer;color:${
            idx === _sharePickerStack.length - 1 ? "var(--accent)" : "var(--text-sub)"
          };">${_escapeShareHtml(step.name)}</span>`
      )
      .join(` <i class="ri-arrow-right-s-line"></i> `);
  }
  if (backBtn) {
    backBtn.style.display = _sharePickerStack.length > 1 ? "inline-flex" : "none";
  }
  if (targetPill && _selectedShareDestination) {
    targetPill.innerHTML = `<i class="ri-folder-check-fill"></i> Save to: ${_escapeShareHtml(_selectedShareDestination.label)}`;
  }
}

function jumpSharePickerBreadcrumb(idx) {
  if (idx < 0 || idx >= _sharePickerStack.length || !_sharePickerAccount) return;
  _sharePickerStack = _sharePickerStack.slice(0, idx + 1);
  const cur = _sharePickerStack[_sharePickerStack.length - 1];
  const trailLabel = _sharePickerStack.map((s) => s.name).join(" / ");
  _selectedShareDestination = {
    folder_path: idx === 0 ? "" : _sharePickerStack.slice(1).map((s) => s.name).join("/"),
    cloud_folder_id: cur.id,
    account_id: _sharePickerAccount.provider === "sftp" ? "" : _sharePickerAccount.id,
    provider: _sharePickerAccount.provider,
    storage_id: _sharePickerAccount.provider === "sftp" ? _sharePickerAccount.id : "",
    remote_dir: _sharePickerAccount.provider === "sftp" ? cur.id : "",
    label: trailLabel
  };
  fetchSharePickerSubfolders(cur.id);
}
window.jumpSharePickerBreadcrumb = jumpSharePickerBreadcrumb;

function navigateSharePickerBack() {
  if (_sharePickerStack.length > 1) {
    jumpSharePickerBreadcrumb(_sharePickerStack.length - 2);
  }
}
window.navigateSharePickerBack = navigateSharePickerBack;

function enterSharePickerFolder(folderId, folderName) {
  if (!_sharePickerAccount) return;
  _sharePickerStack.push({ id: folderId, name: folderName });
  const trailLabel = _sharePickerStack.map((s) => s.name).join(" / ");
  _selectedShareDestination = {
    folder_path: _sharePickerStack.slice(1).map((s) => s.name).join("/"),
    cloud_folder_id: folderId,
    account_id: _sharePickerAccount.provider === "sftp" ? "" : _sharePickerAccount.id,
    provider: _sharePickerAccount.provider,
    storage_id: _sharePickerAccount.provider === "sftp" ? _sharePickerAccount.id : "",
    remote_dir: _sharePickerAccount.provider === "sftp" ? folderId : "",
    label: trailLabel
  };
  fetchSharePickerSubfolders(folderId);
}
window.enterSharePickerFolder = enterSharePickerFolder;

async function fetchSharePickerSubfolders(folderId) {
  renderSharePickerHeader();
  const listEl = document.getElementById("ps-share-picker-folder-list");
  if (!listEl || !_sharePickerAccount) return;

  listEl.style.display = "block";
  listEl.innerHTML = `<div style="padding:16px;text-align:center;"><div class="vault-spinner small" style="margin:0 auto;"></div></div>`;

  const endpoint =
    _sharePickerAccount.provider === "sftp"
      ? `/api/remote-storage/fetch/${_sharePickerAccount.id}`
      : `/api/cloud/fetch/${_sharePickerAccount.id}`;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_id: folderId })
    });
    const data = await res.json();
    _sharePickerLastFolders = (data.tree || []).filter((it) => it.type === "folder");
    renderSharePickerFolderItems(_sharePickerLastFolders);
  } catch (e) {
    _sharePickerLastFolders = [];
    listEl.innerHTML = `<div style="padding:12px;text-align:center;font-size:11.5px;color:#ef4444;">Could not load subfolders.</div>`;
  }
}

// ========================================================================
// 👥 CONNECTED PEOPLE & GROUPS TOGGLE INSIDE SHARE MODAL
// ========================================================================
async function toggleShareModalCirclePicker(isEnabled) {
  const box = document.getElementById("ps-share-circle-targets-box");
  if (!box) return;
  if (!isEnabled) {
    box.style.display = "none";
    return;
  }

  box.style.display = "flex";
  let state = window.socialCircleState || window.__INITIAL_SOCIAL_STATE__ || { friends: [], groups: [] };

  if ((!state.friends || state.friends.length === 0) && (!state.groups || state.groups.length === 0)) {
    box.innerHTML = `<div style="padding:8px;text-align:center;"><div class="vault-spinner small" style="margin:0 auto;"></div></div>`;
    try {
      const r = await fetch("/api/social/circle?t=" + Date.now());
      if (r.ok) state = await r.json();
    } catch (e) {}
  }

  const groups = state.groups || [];
  const friends = state.friends || [];

  const gHtml = groups
    .map(
      (g) => `
      <label style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-radius:8px;background:var(--surface-card);font-size:12px;cursor:pointer;">
        <span><i class="ri-team-fill" style="color:#a855f7;"></i> <b>${_escapeShareHtml(g.name)}</b> <span style="font-size:10.5px;color:var(--text-sub);">(Group)</span></span>
        <input type="checkbox" class="ps-incoming-circle-cb" data-type="group" value="${_escapeShareHtml(g.group_id)}" />
      </label>`
    )
    .join("");

  const fHtml = friends
    .map(
      (f) => `
      <label style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-radius:8px;background:var(--surface-card);font-size:12px;cursor:pointer;">
        <span><i class="ri-user-smile-fill" style="color:#10b981;"></i> <b>${_escapeShareHtml(f.full_name)}</b></span>
        <input type="checkbox" class="ps-incoming-circle-cb" data-type="user" value="${_escapeShareHtml(f.user_id)}" />
      </label>`
    )
    .join("");

  box.innerHTML =
    gHtml + fHtml ||
    `<div style="font-size:11.5px;color:var(--text-sub);text-align:center;padding:6px;">No connected people or groups yet.</div>`;
}
window.toggleShareModalCirclePicker = toggleShareModalCirclePicker;

// ========================================================================
// 🚀 EXECUTE UPLOAD + PRINT QUEUE + LIVE SOCIAL SHARE
// ========================================================================
async function executeIncomingShareUpload() {
  if (_incomingReadyFiles.length === 0) return;

  const btn = document.getElementById("ps-confirm-share-upload-btn");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="ri-loader-4-line"></i> Saving...`;
  }

  const addToPrint = Boolean(document.getElementById("ps-share-also-print-queue")?.checked);
  const shareWithCircle = Boolean(document.getElementById("ps-share-with-circle-toggle")?.checked);
  const circleTargets = shareWithCircle
    ? Array.from(document.querySelectorAll(".ps-incoming-circle-cb:checked")).map((cb) => ({
        type: cb.dataset.type,
        id: cb.value
      }))
    : [];

  let uploadedCount = 0;

  for (const file of _incomingReadyFiles) {
    const fd = new FormData();
    fd.append("file", file);

    if (_selectedShareDestination) {
      if (_selectedShareDestination.folder_path) fd.append("folder_path", _selectedShareDestination.folder_path);
      if (_selectedShareDestination.cloud_folder_id) fd.append("cloud_folder_id", _selectedShareDestination.cloud_folder_id);
      if (_selectedShareDestination.account_id) fd.append("account_id", _selectedShareDestination.account_id);
      if (_selectedShareDestination.provider) fd.append("provider", _selectedShareDestination.provider);
      if (_selectedShareDestination.storage_id) fd.append("storage_id", _selectedShareDestination.storage_id);
      if (_selectedShareDestination.remote_dir) fd.append("remote_dir", _selectedShareDestination.remote_dir);
    }

    try {
      const res = await fetch("/api/upload-file", { method: "POST", body: fd });
      const data = await res.json();

      if (data.success && data.file_item) {
        uploadedCount++;
        const item = data.file_item;
        const itemPath = `${_selectedShareDestination?.folder_path ? _selectedShareDestination.folder_path + "/" : ""}${item.name}`;

        if (addToPrint) {
          await fetch("/api/print-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              item_path: itemPath,
              name: item.name,
              file_type: item.file_type || "pdf",
              size: item.size || file.size,
              cloud_id: item.cloud_id || "",
              account_id: item.account_id || "",
              account_name: item.account_name || "Cloud Vault",
              provider: item.provider || "google"
            })
          });
        }

        if (circleTargets.length > 0) {
          await fetch("/api/social/share", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              targets: circleTargets,
              item: {
                ...item,
                item_path: itemPath,
                allow_print: true
              }
            })
          });
        }
      }
    } catch (err) {}
  }

  await discardIncomingSharedFiles();

  if (typeof showToast === "function") {
    showToast(
      uploadedCount > 0
        ? `${uploadedCount} file(s) saved${circleTargets.length ? " & shared live" : ""}!`
        : "Upload failed. Check your cloud drive connection.",
      uploadedCount > 0 ? "success" : "error"
    );
  }
  if (typeof bootAuthenticatedDashboard === "function") {
    bootAuthenticatedDashboard();
  }
}
window.executeIncomingShareUpload = executeIncomingShareUpload;

async function discardIncomingSharedFiles() {
  incomingShareModalActive = false;
  _incomingReadyFiles = [];
  if ("caches" in window) {
    try {
      await caches.delete("printsafe-shared-incoming");
    } catch (e) {}
  }
  try {
    await fetch("/api/share-target/clear", { method: "POST" });
  } catch (e) {}
  const modal = document.getElementById("ps-incoming-share-modal");
  if (modal) modal.style.display = "none";
}
window.discardIncomingSharedFiles = discardIncomingSharedFiles;

// ========================================================================
// 🔔 WEB PUSH SUBSCRIPTION & TOGGLE SWITCH MANAGER (ANDROID & iOS 16.4+)
// ========================================================================
function _urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function _updatePushUiIndicators(isActive) {
  const toggle = document.getElementById("ps-push-toggle");
  const label = document.getElementById("ps-push-label");
  if (toggle) toggle.checked = Boolean(isActive);
  if (label) label.textContent = isActive ? "Push ON" : "Push OFF";
}

async function initPushToggleState() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const isActive = Boolean(sub && Notification.permission === "granted");
    _updatePushUiIndicators(isActive);
  } catch (e) {}
}

async function syncPushSubscriptionWithServer(sendTestPing = false) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    throw new Error("PushManager not available on this URL.");
  }

  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await reg.update();
  await navigator.serviceWorker.ready;

  const keyRes = await fetch("/api/push/vapid-public-key");
  const { public_key } = await keyRes.json();

  let sub = await reg.pushManager.getSubscription();
  if (sub && sendTestPing) {
    await sub.unsubscribe();
    sub = null;
  }

  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: _urlBase64ToUint8Array(public_key)
    });
  }

  const saveRes = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON() })
  });
  const saveData = await saveRes.json();
  if (!saveRes.ok || !saveData.success) {
    throw new Error(saveData.error || "DB subscribe failed");
  }

  _updatePushUiIndicators(true);

  if (sendTestPing) {
    const testRes = await fetch("/api/push/test", { method: "POST" });
    const testData = await testRes.json();
    if (!testData.success) {
      throw new Error((testData.errors && testData.errors[0]) || "Server push failed");
    }
  }
  return true;
}

async function toggleMobileWebPush(checkbox) {
  if (checkbox && checkbox.checked) {
    try {
      if (!("Notification" in window)) {
        throw new Error("Notifications not supported. On iOS, first Add to Home Screen.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Permission status: " + permission + ". Enable in Phone App Settings.");
      }
      await syncPushSubscriptionWithServer(true);
      if (typeof showToast === "function") {
        showToast("Push Active! Check your phone notification bar.", "success");
      }
    } catch (err) {
      _updatePushUiIndicators(false);
      if (typeof showToast === "function") {
        showToast("Push Error: " + (err.message || err), "error");
      }
    }
  } else {
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await fetch("/api/push/unsubscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint })
        }).catch(() => {});
        await sub.unsubscribe();
      }
      _updatePushUiIndicators(false);
      if (typeof showToast === "function") {
        showToast("Mobile push notifications turned off.", "info");
      }
    } catch (err) {
      _updatePushUiIndicators(true);
    }
  }
}
window.toggleMobileWebPush = toggleMobileWebPush;

async function enableMobileWebPush(event) {
  if (event) event.stopPropagation();
  await toggleMobileWebPush({ checked: true });
}
window.enableMobileWebPush = enableMobileWebPush;

// Auto-refresh subscription silently if permission was already granted
window.addEventListener("load", async () => {
  await initPushToggleState();
  if ("Notification" in window && Notification.permission === "granted") {
    syncPushSubscriptionWithServer(false).catch(() => {});
  }
});

// ========================================================================
// 🎯 ACTIONABLE NOTIFICATION DEEP-LINK ROUTER
// ========================================================================
function handleNotificationDeepLink(rawUrl = null) {
  let targetSearch = window.location.search;
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      targetSearch = parsed.search;
    } catch (e) {}
  }

  const params = new URLSearchParams(targetSearch);
  const openTarget = params.get("open");
  if (!openTarget) return false;

  const id = params.get("id");
  const type = params.get("type");
  const key = params.get("key");

  if (openTarget === "shared") {
    if (typeof switchMainTab === "function") {
      switchMainTab("shared");
    } else if (typeof selectNavCategory === "function") {
      selectNavCategory("shared");
    }
    if (id && typeof openSharedItemById === "function") {
      setTimeout(() => openSharedItemById(id, type), 350);
    }
  } else if (openTarget === "connections") {
    if (typeof openSocialModal === "function") {
      openSocialModal("requests");
    } else if (typeof openConnectionsModal === "function") {
      openConnectionsModal("requests");
    }
  } else if (openTarget === "feature") {
    if (typeof openFeatureHighlight === "function") {
      openFeatureHighlight(key);
    } else if (typeof openSettingsModal === "function") {
      openSettingsModal(key);
    }
  }

  if (!rawUrl && window.location.search.includes("open=")) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }
  return true;
}
window.handleNotificationDeepLink = handleNotificationDeepLink;

document.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => handleNotificationDeepLink(), 250);
});