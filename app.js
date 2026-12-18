/**
 * HIRO AI - メインアプリケーションコントローラ (v1.0.0)
 * -------------------------------------------------------------------------
 * - 管理者承認ゲート＆ID/PW＋確認コード認証＆クロスデバイス暗号化同期
 * - 第一軸：現場マルチモーダルAI相談 ＆ 訂正指示書vs修正ファイル自動照合
 * - 第二軸：基本設定24項目 ＆ 深層60問（軸見出し非表示）＆ 本人専用レポート＆処方箋
 * - 管理者コンソール（承認・停止・仮PW発行・Zero-Admin-Accessマスキング済育成サマリー）
 */
(() => {
  'use strict';

  const CFG = window.HIRO_AI_CONFIG || {};
  const Privacy = window.HiroPrivacy;
  const Parser = window.HiroFileParser;
  const Profile = window.HiroProfileEngine;
  const FieldAI = window.HiroFieldAI;
  const CommanderOS = window.HiroCommanderOS;

  const LS_PREFIX = 'HIRO_AI_V1_';

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    session: null, // { loginId, name, company, isAdmin, passphrase }
    vault: createEmptyVault(),
    activeView: 'field',
    fieldAnswerMode: 'doppelganger',
    fieldAudience: 'auto',
    fieldPreset: 'ur',
    comparePreset: 'ur',
    fieldFiles: [],
    instFiles: [],
    revFiles: [],
    step2Page: 0, // 0..5 (10 questions per page)
    selectedGoalId: 'leader',
    lastFieldResult: '',
    lastCompareResult: ''
  };

  function createEmptyVault() {
    return {
      step1: {},
      step2: {},
      evaluation: null,
      selectedGoalId: 'leader',
      summaryShared: false,
      history: [],
      apiConfig: {
        apiKey: CFG.geminiApiKey || '',
        proxyUrl: CFG.geminiProxyUrl || '',
        model: CFG.geminiModel || 'gemini-3.5-flash-lite',
        personaNote: '',
        personaRules: []
      },
      commander: CommanderOS ? CommanderOS.createDefaultCommanderData() : { assets: [], recoveries: [], gateHistory: [], onboardChecks: Array(9).fill(false) }
    };
  }

  // =========================================================================
  // Storage & Firebase Realtime Database Sync Layer
  // =========================================================================
  function getSysSettings() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS_PREFIX + 'SYS') || '{}'); } catch (_) {}
    return {
      firebaseDatabaseURL: (saved.firebaseDatabaseURL !== undefined ? saved.firebaseDatabaseURL : (CFG.firebaseDatabaseURL || '')).replace(/\/+$/, ''),
      adminPinHash: saved.adminPinHash || '',
      defaultAdminPin: CFG.defaultAdminPin || 'HIRO2026'
    };
  }

  function saveSysSettings(partial) {
    const cur = getSysSettings();
    const next = { ...cur, ...partial };
    localStorage.setItem(LS_PREFIX + 'SYS', JSON.stringify(next));
    return next;
  }

  function getDbUrl() {
    return getSysSettings().firebaseDatabaseURL;
  }

  function loadLocalTree() {
    try {
      return JSON.parse(localStorage.getItem(LS_PREFIX + 'DB_TREE') || '{}');
    } catch (_) { return {}; }
  }

  function saveLocalTree(tree) {
    localStorage.setItem(LS_PREFIX + 'DB_TREE', JSON.stringify(tree));
  }

  function treeGet(tree, path) {
    const segs = String(path || '').split('/').filter(Boolean);
    let cur = tree;
    for (const s of segs) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = cur[s];
    }
    return cur === undefined ? null : cur;
  }

  function treeSet(tree, path, val) {
    const segs = String(path || '').split('/').filter(Boolean);
    if (!segs.length) return;
    let cur = tree;
    for (let i = 0; i < segs.length - 1; i++) {
      if (!cur[segs[i]] || typeof cur[segs[i]] !== 'object') cur[segs[i]] = {};
      cur = cur[segs[i]];
    }
    cur[segs[segs.length - 1]] = val;
  }

  function treeDelete(tree, path) {
    const segs = String(path || '').split('/').filter(Boolean);
    if (!segs.length) return;
    let cur = tree;
    for (let i = 0; i < segs.length - 1; i++) {
      if (!cur[segs[i]] || typeof cur[segs[i]] !== 'object') return;
      cur = cur[segs[i]];
    }
    delete cur[segs[segs.length - 1]];
  }

  async function dbGet(path) {
    const base = getDbUrl();
    if (base) {
      try {
        const res = await fetch(`${base}/hiroai/${path}.json`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          const tree = loadLocalTree();
          treeSet(tree, path, data);
          saveLocalTree(tree);
          return { data, remote: true };
        }
      } catch (e) {
        console.warn('Firebase GET fallback to local:', e);
      }
    }
    return { data: treeGet(loadLocalTree(), path), remote: false };
  }

  async function dbPut(path, value) {
    const tree = loadLocalTree();
    treeSet(tree, path, value);
    saveLocalTree(tree);
    const base = getDbUrl();
    if (base) {
      try {
        const res = await fetch(`${base}/hiroai/${path}.json`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(value)
        });
        if (res.ok) return { ok: true, remote: true };
      } catch (e) {
        console.warn('Firebase PUT fallback to local:', e);
      }
    }
    return { ok: true, remote: false };
  }

  async function dbDelete(path) {
    const tree = loadLocalTree();
    treeDelete(tree, path);
    saveLocalTree(tree);
    const base = getDbUrl();
    if (base) {
      try {
        await fetch(`${base}/hiroai/${path}.json`, { method: 'DELETE' });
      } catch (_) {}
    }
  }

  function sanitizeId(id) {
    return String(id || '').trim().toLowerCase().replace(/[^a-z0-9_.\-]/g, '');
  }

  // =========================================================================
  // UI Utilities (Toast, Markdown Renderer, Escape)
  // =========================================================================
  let toastTimer = null;
  function showToast(msg, ms = 2800) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderMarkdown(mdText) {
    const lines = String(mdText || '').split(/\r?\n/);
    let html = '';
    let inList = false;
    let inTable = false;
    let tableRows = [];

    const inlineFmt = (s) => esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

    const flushTable = () => {
      if (!inTable || !tableRows.length) return;
      html += '<table><thead><tr>';
      const header = tableRows[0];
      header.forEach((cell) => { html += `<th>${inlineFmt(cell)}</th>`; });
      html += '</tr></thead><tbody>';
      for (let i = 1; i < tableRows.length; i++) {
        // skip markdown separator row
        if (tableRows[i].every((c) => /^[:\-\s]+$/.test(c))) continue;
        html += '<tr>';
        tableRows[i].forEach((cell) => { html += `<td>${inlineFmt(cell)}</td>`; });
        html += '</tr>';
      }
      html += '</tbody></table>';
      inTable = false;
      tableRows = [];
    };

    const flushList = () => {
      if (inList) { html += '</ul>'; inList = false; }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith('|') && line.endsWith('|')) {
        flushList();
        inTable = true;
        const cells = line.slice(1, -1).split('|').map((c) => c.trim());
        tableRows.push(cells);
        continue;
      } else {
        flushTable();
      }

      if (!line) {
        flushList();
        html += '<div style="height:6px;"></div>';
        continue;
      }
      if (line.startsWith('### ')) {
        flushList();
        html += `<h3>${inlineFmt(line.slice(4))}</h3>`;
      } else if (line.startsWith('## ')) {
        flushList();
        html += `<h2>${inlineFmt(line.slice(3))}</h2>`;
      } else if (line.startsWith('# ')) {
        flushList();
        html += `<h2>${inlineFmt(line.slice(2))}</h2>`;
      } else if (/^[-*・]\s+/.test(line)) {
        if (!inList) { html += '<ul>'; inList = true; }
        html += `<li>${inlineFmt(line.replace(/^[-*・]\s+/, ''))}</li>`;
      } else if (/^\d+\.\s+/.test(line)) {
        flushList();
        html += `<p style="margin:4px 0;"><strong>${esc(line.match(/^\d+\./)[0])}</strong> ${inlineFmt(line.replace(/^\d+\.\s+/, ''))}</p>`;
      } else {
        flushList();
        html += `<p style="margin:4px 0;">${inlineFmt(line)}</p>`;
      }
    }
    flushTable();
    flushList();
    return html;
  }

  // =========================================================================
  // Auth & Approval Gate Logic
  // =========================================================================
  function updateSyncBadge() {
    const url = getDbUrl();
    const authEl = document.getElementById('authSyncStatus');
    const sideEl = document.getElementById('sideSyncBadge');
    if (url) {
      authEl.textContent = '☁️ Firebase クラウド同期ON（全デバイス引き継ぎ対応）';
      if (sideEl) { sideEl.textContent = '☁️ 同期'; sideEl.title = url; }
    } else {
      authEl.textContent = '📱 ローカル暗号化モード（Firebase設定でクラウド同期可）';
      if (sideEl) { sideEl.textContent = '🔒 ローカル'; sideEl.title = '管理画面でFirebase URLを設定すると複数端末同期できます'; }
    }
  }

  async function saveCurrentVault() {
    if (!state.session) return;
    const envelope = await Privacy.encryptPrivateVault(state.vault, state.session.passphrase);
    await dbPut(`privateVaults/${state.session.loginId}`, envelope);
  }

  function normalizeGeminiModel(m) {
    const def = CFG.geminiModel || 'gemini-3.5-flash-lite';
    if (!m || m === 'gemini-2.5-flash' || m === 'gemini-2.0-flash') return def;
    return m;
  }

  async function loadCurrentVault() {
    if (!state.session) return;
    const { data } = await dbGet(`privateVaults/${state.session.loginId}`);
    if (data && data.ct) {
      try {
        const decrypted = await Privacy.decryptPrivateVault(data, state.session.passphrase);
        state.vault = { ...createEmptyVault(), ...decrypted };
        if (!state.vault.apiConfig) state.vault.apiConfig = { apiKey: '', proxyUrl: '', model: CFG.geminiModel || 'gemini-3.5-flash-lite' };
        state.vault.apiConfig.model = normalizeGeminiModel(state.vault.apiConfig.model);
        if (!Array.isArray(state.vault.apiConfig.personaRules)) state.vault.apiConfig.personaRules = [];
        if (CommanderOS) CommanderOS.ensureCommanderData(state.vault);
        state.selectedGoalId = state.vault.selectedGoalId || 'leader';
        return;
      } catch (e) {
        console.warn('Vault decrypt failed:', e);
        showToast('暗号化データの復号に失敗しました（新規領域で開始します）', 3500);
      }
    }
    state.vault = createEmptyVault();
  }

  // =========================================================================
  // Persistent Auto-Login Session Layer (Device-Encrypted Local Storage)
  // =========================================================================
  const SESSION_ENC_KEY = LS_PREFIX + 'SESSION_ENC';
  const DEVICE_SECRET_KEY = LS_PREFIX + 'DEVICE_SECRET';
  const LAST_VIEW_KEY = LS_PREFIX + 'LAST_VIEW';

  function getOrCreateDeviceSecret() {
    try {
      let secret = localStorage.getItem(DEVICE_SECRET_KEY);
      if (!secret) {
        const bytes = new Uint8Array(32);
        if (window.crypto && window.crypto.getRandomValues) {
          window.crypto.getRandomValues(bytes);
        } else {
          for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        secret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        localStorage.setItem(DEVICE_SECRET_KEY, secret);
      }
      return secret;
    } catch (_) {
      return 'HIRO_LOCAL_DEVICE_FALLBACK';
    }
  }

  async function persistSession(session) {
    if (!session) return;
    try {
      const secret = getOrCreateDeviceSecret();
      const envelope = await Privacy.encryptPrivateVault({
        loginId: session.loginId,
        name: session.name,
        company: session.company || '',
        isAdmin: !!session.isAdmin,
        passphrase: session.passphrase,
        savedAt: new Date().toISOString()
      }, secret);
      localStorage.setItem(SESSION_ENC_KEY, JSON.stringify(envelope));
    } catch (e) {
      console.warn('Session persist skipped:', e);
    }
  }

  function clearPersistedSession() {
    try {
      localStorage.removeItem(SESSION_ENC_KEY);
      localStorage.removeItem(LAST_VIEW_KEY);
    } catch (_) {}
  }

  async function tryAutoLogin() {
    let raw = null;
    try { raw = localStorage.getItem(SESSION_ENC_KEY); } catch (_) {}
    if (!raw) return false;

    const statusEl = document.getElementById('authSyncStatus');
    const prevStatus = statusEl ? statusEl.textContent : '';
    if (statusEl) statusEl.textContent = '🔄 前回のログイン状態を復元中...';

    try {
      const envelope = JSON.parse(raw);
      const secret = getOrCreateDeviceSecret();
      const saved = await Privacy.decryptPrivateVault(envelope, secret);
      if (!saved || !saved.loginId || !saved.passphrase) {
        clearPersistedSession();
        if (statusEl) statusEl.textContent = prevStatus;
        return false;
      }

      if (saved.isAdmin) {
        // Re-verify Admin PIN in case it was changed from another device
        const pin = String(saved.passphrase).replace(/^ADMIN_VAULT_/, '');
        const sys = getSysSettings();
        const remoteSettings = await dbGet('settings/adminPinHash');
        const storedHash = (remoteSettings && remoteSettings.data) || sys.adminPinHash;
        let valid = false;
        if (storedHash) {
          const h = await Privacy.hashSecret(pin, 'HIRO_ADMIN_PIN');
          valid = (h === storedHash);
        } else {
          valid = (pin === sys.defaultAdminPin || pin === '0617');
        }
        if (!valid) {
          clearPersistedSession();
          if (statusEl) statusEl.textContent = prevStatus;
          showToast('管理者PINが変更されたため、再度ログインしてください', 3500);
          return false;
        }
        state.session = {
          loginId: 'nakai_admin',
          name: saved.name || CFG.adminDisplayName || '中井 裕士（管理者）',
          company: saved.company || CFG.brandOwner || '株式会社HIROes',
          isAdmin: true,
          passphrase: saved.passphrase,
          remembered: true
        };
      } else {
        // Re-verify user approval status & password hash
        const { data: user } = await dbGet(`users/${saved.loginId}`);
        if (!user || user.status !== 'approved') {
          clearPersistedSession();
          if (statusEl) statusEl.textContent = prevStatus;
          if (user && user.status === 'suspended') {
            showToast('このアカウントは現在利用停止中です', 3500);
          }
          return false;
        }
        const pwHash = await Privacy.hashSecret(saved.passphrase, `USER_${saved.loginId}`);
        if (pwHash !== user.pwHash) {
          clearPersistedSession();
          if (statusEl) statusEl.textContent = prevStatus;
          showToast('パスワードが変更されたため、再度ログインしてください', 3500);
          return false;
        }
        state.session = {
          loginId: saved.loginId,
          name: user.name || saved.name,
          company: user.company || saved.company || '',
          isAdmin: false,
          passphrase: saved.passphrase,
          remembered: true
        };
      }

      await loadCurrentVault();
      let lastView = 'field';
      try {
        const v = localStorage.getItem(LAST_VIEW_KEY);
        if (v && document.getElementById(`view-${v}`) && (v !== 'admin' || state.session.isAdmin)) {
          lastView = v;
        }
      } catch (_) {}
      enterApp(state.session, lastView);
      return true;
    } catch (e) {
      console.warn('Auto-login skipped:', e);
      clearPersistedSession();
      if (statusEl) statusEl.textContent = prevStatus;
      return false;
    }
  }

  function enterApp(session, initialView = 'field') {
    state.session = session;
    document.getElementById('authScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');

    document.getElementById('sideUserName').textContent = session.name;
    document.getElementById('sideUserRole').textContent = session.isAdmin
      ? '👑 管理者（中井OSオーナー）'
      : `${session.company || '承認済メンバー'} / ID: ${session.loginId}`;

    document.getElementById('navAdminBtn').classList.toggle('hidden', !session.isAdmin);
    document.getElementById('mobileAdminBtn').classList.toggle('hidden', !session.isAdmin);
    document.getElementById('accountSecuritySection').classList.toggle('hidden', session.isAdmin);

    updateSyncBadge();
    renderStep1Form();
    renderStep2Page();
    renderReport();
    renderHistory(); renderPersonaRulesUI();
    if (CommanderOS) {
      CommanderOS.init({
        getVault: () => state.vault,
        saveVault: saveCurrentVault,
        showToast,
        switchView,
        getSession: () => state.session,
        loadToFieldAI: (promptText, toastMsg) => {
          const qEl = document.getElementById('fieldQuestion');
          if (qEl) qEl.value = promptText;
          switchView('field');
          if (toastMsg) showToast(toastMsg, 3000);
          if (qEl) qEl.focus();
        }
      });
    }
    switchView(initialView || 'field');
    if (session.isAdmin) loadAdminPanel();
  }

  function logout() {
    clearPersistedSession();
    state.session = null;
    state.vault = createEmptyVault();
    state.fieldFiles = [];
    state.instFiles = [];
    state.revFiles = [];
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('authScreen').classList.remove('hidden');
    document.getElementById('loginPw').value = '';
    document.getElementById('adminPinInput').value = '';
    document.getElementById('loginOtpWrap').classList.add('hidden');
    showToast('ログアウトしました');
  }

  // Auth tab switching
  document.querySelectorAll('.auth-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.auth-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const t = btn.dataset.authTab;
      document.getElementById('loginForm').classList.toggle('hidden', t !== 'login');
      document.getElementById('applyForm').classList.toggle('hidden', t !== 'apply');
      document.getElementById('adminLoginForm').classList.toggle('hidden', t !== 'admin');
    });
  });

  // Form: User Application (Approval Gate)
  document.getElementById('applyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('applyMessage');
    const name = document.getElementById('applyName').value.trim();
    const company = document.getElementById('applyCompany').value.trim();
    const loginId = sanitizeId(document.getElementById('applyLoginId').value);
    const pw = document.getElementById('applyPw').value;
    const note = document.getElementById('applyNote').value.trim();

    if (!loginId || loginId.length < 3) {
      msgEl.style.color = '#C62828';
      msgEl.textContent = 'ログインIDは半角英数字3文字以上で入力してください。';
      return;
    }
    if (loginId === 'admin' || loginId === 'nakai_admin') {
      msgEl.style.color = '#C62828';
      msgEl.textContent = 'このIDは予約済みです。別のIDを指定してください。';
      return;
    }

    const existing = await dbGet(`users/${loginId}`);
    if (existing.data) {
      msgEl.style.color = '#C62828';
      msgEl.textContent = 'このログインIDは既に申請または登録されています。別のIDをお試しください。';
      return;
    }

    const pwHash = await Privacy.hashSecret(pw, `USER_${loginId}`);
    const userRecord = {
      loginId,
      name,
      company,
      note,
      pwHash,
      otpHash: '',
      status: 'pending', // 管理者承認必須
      appliedAt: new Date().toISOString(),
      approvedAt: null
    };

    await dbPut(`users/${loginId}`, userRecord);
    msgEl.style.color = '#1B7A43';
    msgEl.textContent = `✅ 利用申請を送信しました（ID: ${loginId}）。管理者（中井）の承認完了後、「IDログイン」タブからログインしてください。`;
    e.target.reset();
    showToast('利用申請を送信しました（管理者承認待ち）');
  });

  // Form: User ID/PW Login
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('loginMessage');
    msgEl.textContent = '';

    const loginId = sanitizeId(document.getElementById('loginId').value);
    const pw = document.getElementById('loginPw').value;
    const otpInput = document.getElementById('loginOtp').value.trim();

    const { data: user } = await dbGet(`users/${loginId}`);
    if (!user) {
      msgEl.textContent = 'ログインIDが見つかりません。初回の方は「利用申請」タブから申請してください。';
      return;
    }
    if (user.status === 'pending') {
      msgEl.textContent = '⏳ 管理者（中井）の承認待ちです。承認完了後にログイン可能になります。';
      return;
    }
    if (user.status === 'suspended') {
      msgEl.textContent = '⛔ このアカウントは現在利用停止中です。管理者へお問い合わせください。';
      return;
    }

    const pwHash = await Privacy.hashSecret(pw, `USER_${loginId}`);
    if (pwHash !== user.pwHash) {
      msgEl.textContent = 'パスワードが一致しません。';
      return;
    }

    if (user.otpHash) {
      document.getElementById('loginOtpWrap').classList.remove('hidden');
      if (!otpInput) {
        msgEl.textContent = '本人確認コード（6桁）を入力して再度ログインを押してください。';
        return;
      }
      const otpHash = await Privacy.hashSecret(otpInput, `OTP_${loginId}`);
      if (otpHash !== user.otpHash) {
        msgEl.textContent = '本人確認コードが一致しません。';
        return;
      }
    }

    const rememberUser = !!(document.getElementById('loginRemember') && document.getElementById('loginRemember').checked);
    state.session = {
      loginId,
      name: user.name,
      company: user.company,
      isAdmin: false,
      passphrase: pw,
      remembered: rememberUser
    };
    if (rememberUser) {
      await persistSession(state.session);
    } else {
      clearPersistedSession();
    }
    await loadCurrentVault();
    enterApp(state.session);
    showToast(`ようこそ、${user.name} さん（暗号化データを同期しました）`);
  });

  // Form: Admin PIN Login
  document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('adminLoginMessage');
    msgEl.textContent = '';
    const pin = document.getElementById('adminPinInput').value.trim();

    const sys = getSysSettings();
    const remoteSettings = await dbGet('settings/adminPinHash');
    const storedHash = (remoteSettings && remoteSettings.data) || sys.adminPinHash;

    let valid = false;
    if (storedHash) {
      const h = await Privacy.hashSecret(pin, 'HIRO_ADMIN_PIN');
      valid = (h === storedHash);
    } else {
      valid = (pin === sys.defaultAdminPin || pin === '0617');
    }

    if (!valid) {
      msgEl.textContent = '管理者PINが正しくありません。';
      return;
    }

    const rememberAdmin = !!(document.getElementById('adminRemember') && document.getElementById('adminRemember').checked);
    state.session = {
      loginId: 'nakai_admin',
      name: CFG.adminDisplayName || '中井 裕士（管理者）',
      company: CFG.brandOwner || '株式会社HIROes',
      isAdmin: true,
      passphrase: `ADMIN_VAULT_${pin}`,
      remembered: rememberAdmin
    };
    if (rememberAdmin) {
      await persistSession(state.session);
    } else {
      clearPersistedSession();
    }
    await loadCurrentVault();
    enterApp(state.session);
    showToast('👑 管理者モードでログインしました');
  });

  // =========================================================================
  // View Navigation
  // =========================================================================
  function switchView(viewName) {
    if (viewName === 'admin' && (!state.session || !state.session.isAdmin)) return;
    state.activeView = viewName;
    if (state.session && state.session.remembered) {
      try { localStorage.setItem(LAST_VIEW_KEY, viewName); } catch (_) {}
    }

    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
    });
    document.querySelectorAll('.nav-item, .m-nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    if (viewName === 'report') renderReport();
    if (viewName === 'history') renderHistory();
    if ((viewName === 'verify' || viewName === 'guide') && CommanderOS) CommanderOS.renderAll();
    if (viewName === 'admin') loadAdminPanel();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // =========================================================================
  // First Axis: Field Multimodal AI & Document Comparison
  // =========================================================================
  function renderPresetBar(containerId, activeKey, onSelect) {
    const el = document.getElementById(containerId);
    el.innerHTML = Object.values(FieldAI.CLIENT_PRESETS).map((p) => `
      <button type="button" class="preset-chip ${p.id === activeKey ? 'active' : ''}" data-preset="${p.id}">
        ${esc(p.name)}
      </button>
    `).join('');
    el.querySelectorAll('.preset-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        onSelect(btn.dataset.preset);
        renderPresetBar(containerId, btn.dataset.preset, onSelect);
      });
    });
  }

  function renderFileChips(containerId, fileArr, onRemove) {
    const el = document.getElementById(containerId);
    if (!fileArr.length) {
      el.innerHTML = '';
      return;
    }
    const iconMap = { image: '🖼️', pdf: '📕', excel: '📗', word: '📘', ppt: '📙', text: '📄', other: '📎' };
    el.innerHTML = fileArr.map((f) => `
      <div class="file-chip">
        ${f.previewUrl ? `<img src="${f.previewUrl}" alt="">` : `<span style="font-size:22px;">${iconMap[f.kind] || '📎'}</span>`}
        <div class="file-chip-info">
          <div class="file-chip-name">${esc(f.name)}</div>
          <div class="file-chip-meta">${esc(f.sizeLabel)} ・ ${esc(f.statusNote)}</div>
        </div>
        <button type="button" class="file-chip-remove" data-fid="${f.id}">✕</button>
      </div>
    `).join('');
    el.querySelectorAll('.file-chip-remove').forEach((btn) => {
      btn.addEventListener('click', () => onRemove(btn.dataset.fid));
    });
  }

  async function handleFilesAdded(fileList, targetArr, listElId) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    showToast(`${files.length}件のファイルを読み込み中...`);
    for (const file of files) {
      try {
        const parsed = await Parser.parseFile(file);
        targetArr.push(parsed);
      } catch (e) {
        showToast(`${file.name} の読込エラー: ${e.message}`, 3500);
      }
    }
    const handleRemove = (fid) => {
      const idx = targetArr.findIndex((x) => x.id === fid);
      if (idx >= 0) targetArr.splice(idx, 1);
      renderFileChips(listElId, targetArr, handleRemove);
    };
    renderFileChips(listElId, targetArr, handleRemove);
    showToast('ファイルの読み込みが完了しました');
  }

  // Bind Field AI upload inputs & drag-drop
  ['fieldFileInput', 'fieldCameraInput'].forEach((id) => {
    document.getElementById(id).addEventListener('change', (e) => {
      handleFilesAdded(e.target.files, state.fieldFiles, 'fieldFileList');
      e.target.value = '';
    });
  });
  const dropZone = document.getElementById('fieldDropZone');
  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    handleFilesAdded(e.dataTransfer.files, state.fieldFiles, 'fieldFileList');
  });

  // Bind Compare upload inputs
  ['instFileInput', 'instCameraInput'].forEach((id) => {
    document.getElementById(id).addEventListener('change', (e) => {
      handleFilesAdded(e.target.files, state.instFiles, 'instFileList');
      e.target.value = '';
    });
  });
  ['revFileInput', 'revCameraInput'].forEach((id) => {
    document.getElementById(id).addEventListener('change', (e) => {
      handleFilesAdded(e.target.files, state.revFiles, 'revFileList');
      e.target.value = '';
    });
  });

  // Voice Input Controllers
  let fieldVoiceBase = '';
  const fieldVoiceBtn = document.getElementById('fieldVoiceBtn');
  const fieldVoiceStatus = document.getElementById('fieldVoiceStatus');
  const fieldVoice = FieldAI.createVoiceController({
    onTranscript(finalText, interim) {
      const qEl = document.getElementById('fieldQuestion');
      qEl.value = (fieldVoiceBase ? fieldVoiceBase + '\n' : '') + finalText + interim;
    },
    onStatusChange(active) {
      fieldVoiceBtn.classList.toggle('recording', active);
      fieldVoiceBtn.textContent = active ? '⏹️ 音声入力を停止' : '🎙️ 音声で入力する';
      fieldVoiceStatus.textContent = active ? '🔴 音声を聞き取っています... 現場の状況をそのまま話してください' : '';
    },
    onError(err) { showToast(err, 3600); }
  });
  fieldVoiceBtn.addEventListener('click', () => {
    if (fieldVoice.isActive && fieldVoice.isActive()) {
      fieldVoice.stop();
    } else {
      fieldVoiceBase = document.getElementById('fieldQuestion').value.trim();
      fieldVoice.start();
    }
  });

  let compareVoiceBase = '';
  const compareVoiceBtn = document.getElementById('compareVoiceBtn');
  const compareVoice = FieldAI.createVoiceController({
    onTranscript(finalText, interim) {
      document.getElementById('compareNote').value = (compareVoiceBase ? compareVoiceBase + ' ' : '') + finalText + interim;
    },
    onStatusChange(active) {
      compareVoiceBtn.classList.toggle('recording', active);
      compareVoiceBtn.textContent = active ? '⏹️' : '🎙️';
    },
    onError(err) { showToast(err, 3600); }
  });
  compareVoiceBtn.addEventListener('click', () => {
    if (compareVoice.isActive && compareVoice.isActive()) {
      compareVoice.stop();
    } else {
      compareVoiceBase = document.getElementById('compareNote').value.trim();
      compareVoice.start();
    }
  });

  // Execute Field AI
  document.getElementById('fieldSubmitBtn').addEventListener('click', async () => {
    const q = document.getElementById('fieldQuestion').value.trim();
    if (!q && state.fieldFiles.length === 0) {
      showToast('質問を入力するか、写真・図面・ファイルを添付してください');
      return;
    }
    const btn = document.getElementById('fieldSubmitBtn');
    btn.disabled = true;
    btn.innerHTML = state.fieldAnswerMode === 'doppelganger' ? '<span class="spinner"></span> 中井の思考回路で回答を生成中...' : '<span class="spinner"></span> 写真・図面・ファイルを解析中...';

    try {
      const recentFieldHistory = (state.vault.history || []).filter((h) => h.type === 'field');
      const res = await FieldAI.askFieldAI({
        question: q,
        clientPresetId: state.fieldPreset,
        answerMode: state.fieldAnswerMode,
        targetAudience: state.fieldAudience,
        personaNote: (state.vault.apiConfig && state.vault.apiConfig.personaNote) || '',
        personaRules: (state.vault.apiConfig && state.vault.apiConfig.personaRules) || [],
        files: state.fieldFiles,
        apiConfig: state.vault.apiConfig,
        history: recentFieldHistory,
        constraints: getFieldConstraints()
      });
      state.lastFieldResult = res.answer;
      document.getElementById('fieldResultBadge').textContent = res.mode === 'gemini-live'
        ? (state.fieldAnswerMode === 'doppelganger' ? `🧠 中井ドッペルゲンガー回答（${(FieldAI.TARGET_AUDIENCES[state.fieldAudience] || {}).name || '自動'}）` : `✨ HIRO AI 実務解析完了（${FieldAI.CLIENT_PRESETS[state.fieldPreset].name}）`)
        : '🧭 ローカル構造化チェック（APIキー設定でAI視覚解析が有効になります）';
      document.getElementById('fieldResultBody').innerHTML = renderMarkdown(res.answer);
      document.getElementById('fieldResultArea').classList.remove('hidden');

      // Save to encrypted history
      state.vault.history.unshift({
        id: 'h_' + Date.now(),
        type: 'field',
        createdAt: new Date().toISOString(),
        preset: FieldAI.CLIENT_PRESETS[state.fieldPreset].name,
        question: q || '（添付ファイル解析）',
        fileNames: state.fieldFiles.map((f) => f.name),
        answer: res.answer
      });
      state.vault.history = state.vault.history.slice(0, 40);
      await saveCurrentVault();
    } catch (e) {
      showToast(e.message, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = state.fieldAnswerMode === 'doppelganger' ? '🧠 HIRO AI（中井の分身）に聞く' : '✨ 実行部隊（AI）で実務解析する';
    }
  });

  document.getElementById('fieldResetBtn').addEventListener('click', () => {
    document.getElementById('fieldQuestion').value = '';
    state.fieldFiles = [];
    renderFileChips('fieldFileList', state.fieldFiles, () => {});
    document.getElementById('fieldResultArea').classList.add('hidden');
  });
  document.getElementById('fieldCopyBtn').addEventListener('click', () => {
    navigator.clipboard.writeText(state.lastFieldResult || '');
    showToast('回答をクリップボードにコピーしました');
  });

  // Execute Document Comparison (訂正指示書 vs 修正ファイル)
  document.getElementById('compareSubmitBtn').addEventListener('click', async () => {
    if (!state.instFiles.length || !state.revFiles.length) {
      showToast('「① 訂正指示ファイル」と「② 修正後ファイル」の両方を添付してください', 3500);
      return;
    }
    const btn = document.getElementById('compareSubmitBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 訂正指示と修正ファイルを突合照合中...';

    try {
      const note = document.getElementById('compareNote').value.trim();
      const res = await FieldAI.compareDocuments({
        instructionFiles: state.instFiles,
        revisedFiles: state.revFiles,
        note,
        clientPresetId: state.comparePreset,
        apiConfig: state.vault.apiConfig,
        constraints: getFieldConstraints()
      });
      state.lastCompareResult = res.answer;
      document.getElementById('compareResultBadge').textContent = res.mode === 'gemini-live'
        ? `📑 訂正指示照合完了（指示${state.instFiles.length}件 vs 修正${state.revFiles.length}件）`
        : '📑 ローカル差分照合完了（画像・スキャン赤字比較は⚙️でAPIキー設定）';
      document.getElementById('compareResultBody').innerHTML = renderMarkdown(res.answer);
      document.getElementById('compareResultArea').classList.remove('hidden');

      state.vault.history.unshift({
        id: 'h_' + Date.now(),
        type: 'compare',
        createdAt: new Date().toISOString(),
        preset: FieldAI.CLIENT_PRESETS[state.comparePreset].name,
        question: `訂正照合: [${state.instFiles.map((f) => f.name).join(', ')}] vs [${state.revFiles.map((f) => f.name).join(', ')}]`,
        fileNames: [...state.instFiles.map((f) => '指示:' + f.name), ...state.revFiles.map((f) => '修正:' + f.name)],
        answer: res.answer
      });
      state.vault.history = state.vault.history.slice(0, 40);
      await saveCurrentVault();
    } catch (e) {
      showToast(e.message, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔍 訂正指示と修正ファイルを自動比較・漏れチェック実行';
    }
  });

  document.getElementById('compareResetBtn').addEventListener('click', () => {
    state.instFiles = [];
    state.revFiles = [];
    document.getElementById('compareNote').value = '';
    renderFileChips('instFileList', state.instFiles, () => {});
    renderFileChips('revFileList', state.revFiles, () => {});
    document.getElementById('compareResultArea').classList.add('hidden');
  });
  document.getElementById('compareCopyBtn').addEventListener('click', () => {
    navigator.clipboard.writeText(state.lastCompareResult || '');
    showToast('照合レポートをクリップボードにコピーしました');
  });

  // =========================================================================
  // Second Axis: STEP 1 (24 items) & STEP 2 (60 Qs, Zero Axis Labels)
  // =========================================================================
  function countStep1Filled() {
    let filled = 0;
    const s1 = state.vault.step1 || {};
    for (const cat of Profile.STEP1_CATEGORIES) {
      for (const item of cat.items) {
        const v = s1[item.key];
        if (item.type === 'name_pair') {
          if (v && v.kanji && v.kanji.trim()) filled++;
        } else if (item.type === 'multi') {
          if (Array.isArray(v) && v.length > 0) filled++;
        } else if (item.type === 'select_triple' || item.type === 'select_dual' || item.type === 'dual_single') {
          if (v && item.parts.every((p) => v[p.subKey])) filled++;
        } else {
          if (v) filled++;
        }
      }
    }
    return filled;
  }

  function updateProfileProgressLabels() {
    const s1Count = countStep1Filled();
    document.getElementById('step1ProgressLabel').textContent = `${s1Count} / 24 項目入力済`;
    const s2Count = Object.keys(state.vault.step2 || {}).length;
    document.getElementById('step2ProgressLabel').textContent = `${s2Count} / 60 問完了`;
    const badge = document.getElementById('step2CountBadge');
    if (badge) badge.textContent = `${s2Count} / 60 問完了`;
    const bar = document.getElementById('step2ProgressBar');
    if (bar) bar.style.width = `${Math.round((s2Count / 60) * 100)}%`;
  }

  function renderStep1Form() {
    const container = document.getElementById('step1Container');
    const s1 = state.vault.step1 || {};
    let html = '';

    for (const cat of Profile.STEP1_CATEGORIES) {
      html += `<div class="cat-block"><div class="cat-header">${esc(cat.title)}</div><div class="cat-body">`;
      for (const item of cat.items) {
        html += `<div class="s1-item"><div class="s1-label"><span class="s1-no">${item.no}</span><span>${esc(item.label)}</span></div>`;

        if (item.type === 'name_pair') {
          const val = s1[item.key] || {};
          html += `<div class="select-row">`;
          for (const f of item.fields) {
            html += `<div>
              <div class="sub-part-label">${esc(f.label)}</div>
              <input type="text" class="form-control s1-text" data-key="${item.key}" data-sub="${f.subKey}" value="${esc(val[f.subKey] || '')}" placeholder="${esc(f.placeholder)}">
            </div>`;
          }
          html += `</div>`;
          if (item.note) html += `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${esc(item.note)}</div>`;
        } else if (item.type === 'select_triple' || item.type === 'select_dual') {
          const val = s1[item.key] || {};
          html += `<div class="select-row">`;
          for (const p of item.parts) {
            html += `<div>
              <div class="sub-part-label">${esc(p.label)}</div>
              <select class="form-control s1-select" data-key="${item.key}" data-sub="${p.subKey}">
                <option value="">-- 選択してください --</option>
                ${p.options.map((opt) => `<option value="${esc(opt)}" ${val[p.subKey] === opt ? 'selected' : ''}>${esc(opt)}</option>`).join('')}
              </select>
            </div>`;
          }
          html += `</div>`;
        } else if (item.type === 'dual_single') {
          const val = s1[item.key] || {};
          for (const p of item.parts) {
            html += `<div class="sub-part-label">【${esc(p.label)}】</div><div class="choice-grid">`;
            for (const opt of p.options) {
              const sel = val[p.subKey] === opt ? 'selected' : '';
              html += `<button type="button" class="choice-chip s1-dual-chip ${sel}" data-key="${item.key}" data-sub="${p.subKey}" data-val="${esc(opt)}">${esc(opt)}</button>`;
            }
            html += `</div>`;
          }
        } else if (item.type === 'single') {
          const val = s1[item.key] || '';
          html += `<div class="choice-grid">`;
          for (const opt of item.options) {
            html += `<button type="button" class="choice-chip s1-single-chip ${val === opt ? 'selected' : ''}" data-key="${item.key}" data-val="${esc(opt)}">${esc(opt)}</button>`;
          }
          html += `</div>`;
        } else if (item.type === 'multi') {
          const arr = Array.isArray(s1[item.key]) ? s1[item.key] : [];
          html += `<div class="choice-grid">`;
          for (const opt of item.options) {
            html += `<button type="button" class="choice-chip s1-multi-chip ${arr.includes(opt) ? 'selected' : ''}" data-key="${item.key}" data-max="${item.maxSelect || 0}" data-val="${esc(opt)}">${esc(opt)}</button>`;
          }
          html += `</div>`;
        }
        html += `</div>`;
      }
      html += `</div></div>`;
    }
    container.innerHTML = html;

    // Bind events
    container.querySelectorAll('.s1-text').forEach((inp) => {
      inp.addEventListener('input', () => {
        const k = inp.dataset.key, sub = inp.dataset.sub;
        state.vault.step1[k] = state.vault.step1[k] || {};
        state.vault.step1[k][sub] = inp.value;
        updateProfileProgressLabels();
      });
    });
    container.querySelectorAll('.s1-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        const k = sel.dataset.key, sub = sel.dataset.sub;
        state.vault.step1[k] = state.vault.step1[k] || {};
        state.vault.step1[k][sub] = sel.value;
        updateProfileProgressLabels();
      });
    });
    container.querySelectorAll('.s1-single-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.key, val = btn.dataset.val;
        state.vault.step1[k] = val;
        container.querySelectorAll(`.s1-single-chip[data-key="${k}"]`).forEach((b) => b.classList.toggle('selected', b.dataset.val === val));
        updateProfileProgressLabels();
      });
    });
    container.querySelectorAll('.s1-dual-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.key, sub = btn.dataset.sub, val = btn.dataset.val;
        state.vault.step1[k] = state.vault.step1[k] || {};
        state.vault.step1[k][sub] = val;
        container.querySelectorAll(`.s1-dual-chip[data-key="${k}"][data-sub="${sub}"]`).forEach((b) => b.classList.toggle('selected', b.dataset.val === val));
        updateProfileProgressLabels();
      });
    });
    container.querySelectorAll('.s1-multi-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.key, val = btn.dataset.val, max = parseInt(btn.dataset.max, 10) || 0;
        let arr = Array.isArray(state.vault.step1[k]) ? [...state.vault.step1[k]] : [];
        if (arr.includes(val)) {
          arr = arr.filter((x) => x !== val);
        } else {
          if (max > 0 && arr.length >= max) {
            showToast(`この項目は最大${max}つまで選択できます`);
            return;
          }
          arr.push(val);
        }
        state.vault.step1[k] = arr;
        btn.classList.toggle('selected', arr.includes(val));
        updateProfileProgressLabels();
      });
    });

    updateProfileProgressLabels();
  }

  // Render STEP 2 (10 questions per page; STRICTLY NO AXIS TITLES OR REVERSE TAGS)
  function renderStep2Page() {
    const pageTabsEl = document.getElementById('step2PageTabs');
    let tabsHtml = '';
    for (let p = 0; p < 6; p++) {
      const start = p * 10 + 1;
      const end = start + 9;
      let done = 0;
      for (let qid = start; qid <= end; qid++) if (state.vault.step2[qid]) done++;
      const active = p === state.step2Page ? 'btn-primary' : 'btn-outline';
      tabsHtml += `<button type="button" class="btn btn-sm ${active} s2-page-btn" data-page="${p}">Q${start}〜${end} (${done}/10)</button>`;
    }
    pageTabsEl.innerHTML = tabsHtml;
    pageTabsEl.querySelectorAll('.s2-page-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.step2Page = parseInt(b.dataset.page, 10);
        renderStep2Page();
        window.scrollTo({ top: 180, behavior: 'smooth' });
      });
    });

    const startIdx = state.step2Page * 10;
    const slice = Profile.QUESTIONS.slice(startIdx, startIdx + 10);
    const container = document.getElementById('step2QuestionsContainer');

    // UI strictly renders ONLY question number, pure question text, and uniform 5-choice scale
    container.innerHTML = slice.map((q) => {
      const chosen = state.vault.step2[q.id] || 0;
      return `
        <div class="q-card ${chosen ? 'answered' : ''}" id="qcard_${q.id}">
          <div class="q-head">
            <span class="q-num">Q${q.id}</span>
            <div class="q-text">${esc(q.text)}</div>
          </div>
          <div class="scale-row">
            ${Profile.SCALE_OPTIONS.map((opt) => `
              <button type="button" class="scale-btn ${chosen === opt.value ? 'selected' : ''}" data-qid="${q.id}" data-val="${opt.value}">
                <span class="s-num">${opt.short}</span>
                <span class="s-txt">${esc(opt.label.split('（')[0])}</span>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.scale-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const qid = parseInt(btn.dataset.qid, 10);
        const val = parseInt(btn.dataset.val, 10);
        state.vault.step2[qid] = val;
        const card = document.getElementById(`qcard_${qid}`);
        card.classList.add('answered');
        card.querySelectorAll('.scale-btn').forEach((b) => b.classList.toggle('selected', parseInt(b.dataset.val, 10) === val));
        updateProfileProgressLabels();
        // Refresh page pill count quietly
        const doneInPage = slice.filter((x) => state.vault.step2[x.id]).length;
        const activePill = pageTabsEl.querySelector(`.s2-page-btn[data-page="${state.step2Page}"]`);
        if (activePill) activePill.textContent = `Q${startIdx + 1}〜${startIdx + 10} (${doneInPage}/10)`;
      });
    });

    document.getElementById('step2PrevPageBtn').disabled = state.step2Page === 0;
    document.getElementById('step2NextPageBtn').classList.toggle('hidden', state.step2Page === 5);
    updateProfileProgressLabels();
  }

  // Profile Step Tab Switching
  function switchProfileStep(step) {
    if (step === 'goReport') {
      switchView('report');
      return;
    }
    document.querySelectorAll('.step-tab').forEach((t) => t.classList.toggle('active', t.dataset.profileStep === step));
    document.getElementById('profileStep1Wrap').classList.toggle('hidden', step !== 'step1');
    document.getElementById('profileStep2Wrap').classList.toggle('hidden', step !== 'step2');
    if (step === 'step2') renderStep2Page();
  }

  document.querySelectorAll('.step-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchProfileStep(btn.dataset.profileStep));
  });
  document.getElementById('saveStep1Btn').addEventListener('click', async () => {
    await saveCurrentVault();
    showToast('🔒 基本設定24項目を本人鍵で暗号化保存しました');
  });
  document.getElementById('nextToStep2Btn').addEventListener('click', async () => {
    await saveCurrentVault();
    switchProfileStep('step2');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  document.getElementById('saveStep2DraftBtn').addEventListener('click', async () => {
    await saveCurrentVault();
    showToast('🔒 60問の途中回答を暗号化保存しました');
  });
  document.getElementById('step2PrevPageBtn').addEventListener('click', () => {
    if (state.step2Page > 0) {
      state.step2Page--;
      renderStep2Page();
      window.scrollTo({ top: 180, behavior: 'smooth' });
    }
  });
  document.getElementById('step2NextPageBtn').addEventListener('click', async () => {
    await saveCurrentVault();
    if (state.step2Page < 5) {
      state.step2Page++;
      renderStep2Page();
      window.scrollTo({ top: 180, behavior: 'smooth' });
    }
  });

  // Evaluate 60 Questions -> Generate Report
  document.getElementById('evaluateProfileBtn').addEventListener('click', async () => {
    const missing = Profile.QUESTIONS.filter((q) => !state.vault.step2[q.id]);
    if (missing.length > 0) {
      const firstMissing = missing[0].id;
      const targetPage = Math.floor((firstMissing - 1) / 10);
      state.step2Page = targetPage;
      renderStep2Page();
      showToast(`未回答が残り${missing.length}問あります（まずは Q${firstMissing} をご回答ください）`, 3500);
      const card = document.getElementById(`qcard_${firstMissing}`);
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    state.vault.evaluation = Profile.evaluateProfile(state.vault.step1, state.vault.step2);
    await saveCurrentVault();
    showToast('✨ 本人専用プロファイリングレポートを作成しました');
    switchView('report');
  });

  // =========================================================================
  // STEP 3 & 4: Personal Full Report, Radar Chart, Ideal Goals & Masked Share
  // =========================================================================
  function drawRadarChart(scores) {
    const canvas = document.getElementById('radarCanvas');
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const size = 320;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';

    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2 + 4;
    const R = 104;
    const labels = Profile.AXIS_META.map((a) => a.shortName);

    // Grid polygons (20%, 40%, 60%, 80%, 100%)
    for (let lv = 1; lv <= 5; lv++) {
      const r = (R * lv) / 5;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = -Math.PI / 2 + (Math.PI * 2 * i) / 6;
        const x = cx + r * Math.cos(ang);
        const y = cy + r * Math.sin(ang);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = lv === 5 ? '#9EB2CE' : '#DCE3EE';
      ctx.lineWidth = lv === 5 ? 1.5 : 1;
      ctx.stroke();
    }

    // Spokes + Labels
    ctx.font = 'bold 11px -apple-system, sans-serif';
    ctx.fillStyle = '#0A1628';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI / 2 + (Math.PI * 2 * i) / 6;
      const x = cx + R * Math.cos(ang);
      const y = cy + R * Math.sin(ang);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
      ctx.strokeStyle = '#DCE3EE';
      ctx.stroke();

      const lx = cx + (R + 28) * Math.cos(ang);
      const ly = cy + (R + 22) * Math.sin(ang);
      ctx.fillText(labels[i], lx, ly);
    }

    // Score Polygon
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI / 2 + (Math.PI * 2 * i) / 6;
      const ratio = Math.max(0, Math.min(1, (scores[i] || 0) / 50));
      const x = cx + R * ratio * Math.cos(ang);
      const y = cy + R * ratio * Math.sin(ang);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(212, 175, 55, 0.28)';
    ctx.fill();
    ctx.strokeStyle = '#0A1628';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Score Points
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI / 2 + (Math.PI * 2 * i) / 6;
      const ratio = Math.max(0, Math.min(1, (scores[i] || 0) / 50));
      const x = cx + R * ratio * Math.cos(ang);
      const y = cy + R * ratio * Math.sin(ang);
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#D4AF37';
      ctx.fill();
      ctx.strokeStyle = '#0A1628';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  function renderReport() {
    const ev = state.vault.evaluation;
    const emptyEl = document.getElementById('reportEmptyState');
    const wrapEl = document.getElementById('reportContentWrap');

    if (!ev || !ev.archetype) {
      emptyEl.classList.remove('hidden');
      wrapEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    wrapEl.classList.remove('hidden');

    const arch = ev.archetype;
    document.getElementById('repArchCode').textContent = arch.code;
    const subBadge = document.getElementById('repSubBadge');
    if (ev.subType) {
      subBadge.textContent = `ハイブリッド副傾向: ${ev.subType.code} ${ev.subType.name}`;
      subBadge.classList.remove('hidden');
    } else {
      subBadge.classList.add('hidden');
    }

    const displayUserName = (state.vault.step1.fullName && state.vault.step1.fullName.kanji) || (state.session && state.session.name) || '';
    document.getElementById('repArchName').textContent = `${arch.name}`;
    document.getElementById('repTotalScore').textContent = `${ev.totalScore} / 300`;
    document.getElementById('repArchCore').textContent = (displayUserName ? `${displayUserName} 様の現在地：` : '') + arch.core;

    drawRadarChart(ev.axisScores);

    // Axis Bars
    const barsEl = document.getElementById('repAxisBars');
    barsEl.innerHTML = Profile.AXIS_META.map((ax, i) => {
      const s = ev.axisScores[i];
      const band = ev.axisBands[i];
      const bandColor = band === 'H' ? '#1B7A43' : band === 'M' ? '#B26A00' : '#C62828';
      return `
        <div class="axis-bar-item">
          <div class="axis-bar-top">
            <span>第${ax.id}軸：${esc(ax.fullName)}</span>
            <span style="color:${bandColor};">${s} / 50点 [${band}]</span>
          </div>
          <div class="axis-bar-track"><div class="axis-bar-fill" style="width:${(s / 50) * 100}%;"></div></div>
        </div>
      `;
    }).join('');

    // Contradictions
    const cEl = document.getElementById('repContradictions');
    if (ev.contradictions.length === 0) {
      cEl.innerHTML = `<div class="alert-card" style="background:#EAF7EF;border-left-color:#1B7A43;">
        <h4>✅ 言行一致・建前矛盾ゼロ</h4>
        <p>基本設定の客観事実と60問の回答傾向に大きな矛盾や自己防衛バイアスは検知されませんでした。極めて素直かつ一貫性のある自己客観視ができています。</p>
      </div>`;
    } else {
      cEl.innerHTML = ev.contradictions.map((c) => `
        <div class="alert-card ${c.severity === 'high' ? 'high' : ''}">
          <h4>${esc(c.title)}</h4>
          <p>${esc(c.detail)}</p>
        </div>
      `).join('');
    }

    // Private Insights
    const piEl = document.getElementById('repPrivateInsights');
    if (ev.privateInsights && ev.privateInsights.length) {
      piEl.innerHTML = `<div style="background:#F5F7FB;padding:12px 14px;border-radius:10px;border:1px solid var(--border);">
        <strong style="font-size:13px;color:var(--navy-900);display:block;margin-bottom:6px;">🔐 基本設定クロス分析インサイト（本人限定）</strong>
        <ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--text-main);">
          ${ev.privateInsights.map((txt) => `<li>${esc(txt)}</li>`).join('')}
        </ul>
      </div>`;
    } else {
      piEl.innerHTML = '';
    }

    document.getElementById('repStrengths').textContent = arch.strengths;
    document.getElementById('repRecRole').textContent = `適性ポジション：${arch.recommendedRole}`;
    document.getElementById('repBottleneck').textContent = `${arch.bottleneck}（最優先強化軸：${ev.weakestAxis.fullName}）`;

    // STEP 4: Ideal Goals 5-Choice & Prescription
    renderIdealGoals(ev);

    // Masked Admin Summary Preview
    const maskedPayload = Privacy.stripPrivateFields(
      ev,
      (state.session && state.session.name) || displayUserName,
      (state.session && state.session.company) || ''
    );
    document.getElementById('maskedPayloadPreview').textContent = JSON.stringify(maskedPayload, null, 2);
    document.getElementById('revokeSummaryBtn').classList.toggle('hidden', !state.vault.summaryShared);
    document.getElementById('shareSummaryStatus').textContent = state.vault.summaryShared
      ? '✅ 共有ON（上記マスキング済サマリーのみ管理者閲覧可）'
      : '🔒 完全非共有（OFF：管理者には一切送信されていません）';
  }

  function renderIdealGoals(ev) {
    const grid = document.getElementById('idealGoalGrid');
    grid.innerHTML = Profile.IDEAL_GOALS.map((g) => `
      <button type="button" class="goal-card ${g.id === state.selectedGoalId ? 'active' : ''}" data-gid="${g.id}">
        <strong>${esc(g.title)}</strong>
        <span>${esc(g.subtitle)}</span>
      </button>
    `).join('');

    grid.querySelectorAll('.goal-card').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.selectedGoalId = btn.dataset.gid;
        state.vault.selectedGoalId = btn.dataset.gid;
        renderIdealGoals(ev);
        await saveCurrentVault();
      });
    });

    const presc = Profile.getPrescription(state.selectedGoalId, ev);
    document.getElementById('prescriptionArea').innerHTML = `
      <div class="presc-box presc-stop">
        <strong style="color:#C62828;display:block;margin-bottom:8px;">🚫 明日からやめること（3選）</strong>
        <ol style="margin:0;padding-left:18px;font-size:13px;">
          ${presc.stopList.map((s) => `<li style="margin-bottom:6px;">${esc(s)}</li>`).join('')}
        </ol>
      </div>
      <div class="presc-box presc-start">
        <strong style="color:#1B7A43;display:block;margin-bottom:8px;">✅ 明日からやるべき具体的行動（3選）</strong>
        <ol style="margin:0;padding-left:18px;font-size:13px;">
          ${presc.startList.map((s) => `<li style="margin-bottom:6px;">${esc(s)}</li>`).join('')}
        </ol>
      </div>
    `;
  }

  // Deep-dive Coaching AI using personal evaluation
  document.getElementById('askCoachAiBtn').addEventListener('click', async () => {
    const ev = state.vault.evaluation;
    if (!ev) return;
    const btn = document.getElementById('askCoachAiBtn');
    const outEl = document.getElementById('coachAiOutput');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 中井OSコーチングAIが処方箋を深掘り中...';

    const presc = Profile.getPrescription(state.selectedGoalId, ev);
    const promptText = `以下の自己分析結果に基づき、中井OS（不足の認識・原因の自己帰属・立体思考・責任境界線・相手視点＋α）の観点から、この本人が「${presc.goal.title}」へ到達するための30日間実践トレーニング計画（第1週〜第4週）を温かくも率直に提案してください。
- アーキタイプ: ${ev.archetype.code} ${ev.archetype.name}
- 6軸スコア(各50点): ${Profile.AXIS_META.map((a, i) => `${a.shortName}=${ev.axisScores[i]}`).join(', ')}
- 検知された建前矛盾: ${ev.contradictions.map((c) => c.title).join(' / ') || 'なし'}
- 最優先補強軸: ${ev.weakestAxis.fullName}`;

    try {
      const res = await FieldAI.callGemini({
        apiKey: state.vault.apiConfig.apiKey,
        proxyUrl: state.vault.apiConfig.proxyUrl,
        model: state.vault.apiConfig.model,
        systemPrompt: 'あなたは株式会社HIROes代表・中井裕士の育成哲学（中井OS）を体現した専属コーチングAIです。相手の可能性を信じ、建前を剥がしながらも明日から即動ける具体的・実践的な30日計画を提示してください。',
        parts: [{ text: promptText }]
      });
      const text = res.offline
        ? `## 中井OS 30日間実践ロードマップ（ローカル生成）\n※⚙️設定でGemini APIキーを登録すると、より個別最適化された対話コーチングが生成されます。\n\n- **第1週（不足の直視）**：毎日終業前に「今日の段取り不足1点」と「他責にしかけた瞬間1点」をメモする。\n- **第2週（責任境界線の確立）**：自分の約束領域と他者の領域を紙に線引きし、抱え込みをゼロにする。\n- **第3週（立体思考と＋α）**：発注者・仲間の要望に対して期待を1ミリ超える＋αを毎日1つ実行する。\n- **第4週（仕組み化と定着）**：うまくいった確認手順をチェックリスト化し、周囲へ共有する。`
        : res.text;
      outEl.innerHTML = `<div class="ai-response-box"><div class="markdown-body">${renderMarkdown(text)}</div></div>`;
      outEl.classList.remove('hidden');
    } catch (e) {
      showToast(e.message, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = '🤖 この診断結果を踏まえて中井OSコーチングAIに深掘り相談する';
    }
  });

  // Share / Revoke Masked Summary to Admin
  document.getElementById('shareSummaryBtn').addEventListener('click', async () => {
    if (!state.vault.evaluation || !state.session) return;
    const masked = Privacy.stripPrivateFields(state.vault.evaluation, state.session.name, state.session.company);
    await dbPut(`adminSummaries/${state.session.loginId}`, masked);
    state.vault.summaryShared = true;
    await saveCurrentVault();
    renderReport();
    showToast('✅ 個人情報除外済の育成サマリーのみ管理者に共有しました');
  });

  document.getElementById('revokeSummaryBtn').addEventListener('click', async () => {
    if (!state.session) return;
    await dbDelete(`adminSummaries/${state.session.loginId}`);
    state.vault.summaryShared = false;
    await saveCurrentVault();
    renderReport();
    showToast('🚫 管理者への共有を取り消し、サマリーを削除しました');
  });

  document.getElementById('goStartProfileBtn').addEventListener('click', () => switchView('profile'));
  document.getElementById('reEditProfileBtn').addEventListener('click', () => {
    switchView('profile');
    switchProfileStep('step1');
  });

  // =========================================================================
  // History View
  // =========================================================================
  function renderHistory() {
    const el = document.getElementById('historyList');
    const list = state.vault.history || [];
    if (!list.length) {
      el.innerHTML = `<div class="card" style="text-align:center;color:var(--text-muted);padding:30px;">まだ相談・照合履歴がありません。</div>`;
      return;
    }
    el.innerHTML = list.map((item) => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          <span class="status-badge ${item.type === 'compare' ? 'status-approved' : 'status-pending'}">
            ${item.type === 'compare' ? '📑 訂正指示照合' : '🏗️ 現場AI相談'}
          </span>
          <span style="font-size:11.5px;color:var(--text-muted);">${new Date(item.createdAt).toLocaleString('ja-JP')} ・ ${esc(item.preset || '')}</span>
        </div>
        <div style="font-weight:800;font-size:14px;color:var(--navy-900);margin-bottom:6px;">${esc(item.question)}</div>
        ${item.fileNames && item.fileNames.length ? `<div style="font-size:11.5px;color:var(--text-sub);margin-bottom:8px;">📎 ${esc(item.fileNames.join(' / '))}</div>` : ''}
        <details>
          <summary style="cursor:pointer;font-size:13px;font-weight:700;color:var(--navy-700);">回答・照合レポートを開く</summary>
          <div class="markdown-body" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">${renderMarkdown(item.answer)}</div>
        </details>
      </div>
    `).join('');
  }

  document.getElementById('clearHistoryBtn').addEventListener('click', async () => {
    if (!confirm('保存されている相談・照合履歴をすべて削除しますか？')) return;
    state.vault.history = [];
    await saveCurrentVault();
    renderHistory();
    showToast('履歴を消去しました');
  });

  // =========================================================================
  // Admin Console (Approval Gate & Zero-PII Coaching Summaries)
  // =========================================================================
  async function loadAdminPanel() {
    const usersEl = document.getElementById('adminUsersList');
    const sumEl = document.getElementById('adminSummariesList');
    document.getElementById('adminFbUrl').value = getDbUrl();

    // 1. Users list
    const { data: usersObj } = await dbGet('users');
    const users = usersObj ? Object.values(usersObj) : [];
    // Also merge any local users if remote is empty
    if (!users.length) {
      usersEl.innerHTML = `<div style="font-size:13px;color:var(--text-muted);padding:10px 0;">現在、申請中または登録済みのユーザーはいません。共有URLから利用申請が届くとここに一覧表示されます。</div>`;
    } else {
      const order = { pending: 0, approved: 1, suspended: 2 };
      users.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
      usersEl.innerHTML = users.map((u) => {
        const badgeCls = u.status === 'approved' ? 'status-approved' : u.status === 'suspended' ? 'status-suspended' : 'status-pending';
        const badgeTxt = u.status === 'approved' ? '✓ 承認済' : u.status === 'suspended' ? '⛔ 停止中' : '⏳ 承認待ち';
        return `
          <div class="user-card">
            <div>
              <span class="status-badge ${badgeCls}">${badgeTxt}</span>
              <strong style="margin-left:8px;font-size:15px;">${esc(u.name)}</strong>
              <span style="font-size:12.5px;color:var(--text-sub);margin-left:6px;">(${esc(u.company)})</span>
              <div style="font-size:12px;color:var(--text-muted);margin-top:3px;">
                ID: <code>${esc(u.loginId)}</code> ・ 申請日: ${u.appliedAt ? new Date(u.appliedAt).toLocaleString('ja-JP') : '-'}
                ${u.note ? ` ・ 備考: ${esc(u.note)}` : ''}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${u.status !== 'approved' ? `<button class="btn btn-success btn-sm adm-approve" data-uid="${esc(u.loginId)}">✓ 承認</button>` : ''}
              ${u.status !== 'suspended' ? `<button class="btn btn-outline btn-sm adm-suspend" data-uid="${esc(u.loginId)}">⛔ 停止</button>` : ''}
              <button class="btn btn-outline btn-sm adm-resetpw" data-uid="${esc(u.loginId)}">🔑 仮PW発行</button>
              <button class="btn btn-danger btn-sm adm-delete" data-uid="${esc(u.loginId)}">🗑️ 削除</button>
            </div>
          </div>
        `;
      }).join('');

      usersEl.querySelectorAll('.adm-approve').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const uid = btn.dataset.uid;
          const cur = usersObj[uid];
          if (!cur) return;
          cur.status = 'approved';
          cur.approvedAt = new Date().toISOString();
          await dbPut(`users/${uid}`, cur);
          showToast(`✅ ${cur.name} さんの利用を承認しました`);
          loadAdminPanel();
        });
      });
      usersEl.querySelectorAll('.adm-suspend').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const uid = btn.dataset.uid;
          const cur = usersObj[uid];
          if (!cur) return;
          cur.status = 'suspended';
          await dbPut(`users/${uid}`, cur);
          showToast(`⛔ ${cur.name} さんの利用を停止しました`);
          loadAdminPanel();
        });
      });
      usersEl.querySelectorAll('.adm-resetpw').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const uid = btn.dataset.uid;
          const cur = usersObj[uid];
          if (!cur) return;
          const tempPw = 'HIRO' + Math.floor(1000 + Math.random() * 9000);
          cur.pwHash = await Privacy.hashSecret(tempPw, `USER_${uid}`);
          cur.otpHash = '';
          await dbPut(`users/${uid}`, cur);
          alert(`【仮パスワード発行完了】\n対象: ${cur.name}（ID: ${uid}）\n仮パスワード: ${tempPw}\n\n※本人へお伝えください（ログイン後に設定画面から変更可能です）。`);
          loadAdminPanel();
        });
      });
      usersEl.querySelectorAll('.adm-delete').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const uid = btn.dataset.uid;
          if (!confirm(`ユーザー ID: ${uid} を完全に削除しますか？`)) return;
          await dbDelete(`users/${uid}`);
          await dbDelete(`adminSummaries/${uid}`);
          showToast(`🗑️ ${uid} を削除しました`);
          loadAdminPanel();
        });
      });
    }

    // 2. Masked Summaries List (Zero-PII)
    const { data: sumObj } = await dbGet('adminSummaries');
    const summaries = sumObj ? Object.values(sumObj) : [];
    if (!summaries.length) {
      sumEl.innerHTML = `<div style="font-size:13px;color:var(--text-muted);padding:10px 0;">現在、共有同意済みの育成サマリーはありません。</div>`;
    } else {
      sumEl.innerHTML = summaries.map((s) => `
        <div class="card" style="background:#FAFBFD;margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
            <div>
              <strong style="font-size:15px;color:var(--navy-900);">${esc(s.displayName)}</strong>
              <span style="font-size:12px;color:var(--text-sub);margin-left:6px;">${esc(s.company || '')}</span>
            </div>
            <span class="arch-badge">${esc(s.archetypeCode)} ${esc(s.archetypeName)}</span>
          </div>
          <div style="font-size:12.5px;margin-bottom:6px;">
            <strong>6軸バランス数値（各50点満点 / 計${s.totalScore}点）：</strong>
            第1軸=${s.axisScores.axis1} ／ 第2軸=${s.axisScores.axis2} ／ 第3軸=${s.axisScores.axis3} ／ 第4軸=${s.axisScores.axis4} ／ 第5軸=${s.axisScores.axis5} ／ 第6軸=${s.axisScores.axis6}
          </div>
          <div style="font-size:12.5px;margin-bottom:4px;"><strong>業務上の強み：</strong>${esc(s.businessStrengths)}</div>
          <div style="font-size:12.5px;margin-bottom:4px;"><strong>適性ポジション：</strong>${esc(s.recommendedRole)}</div>
          <div style="font-size:12.5px;color:var(--navy-700);"><strong>推奨育成方針：</strong>${esc(s.coachingPolicy)}</div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:6px;">🛡️ ${esc(s.privacyGuarantee || '個人属性・60問個別回答は物理除外済')}</div>
        </div>
      `).join('');
    }
  }

  document.getElementById('adminReloadBtn').addEventListener('click', () => {
    loadAdminPanel();
    showToast('最新データを再読込しました');
  });
  document.getElementById('copyAppUrlBtn').addEventListener('click', () => {
    navigator.clipboard.writeText(window.location.href.split('#')[0]);
    showToast('🔗 アプリの共有URLをコピーしました');
  });
  document.getElementById('saveAdminSysBtn').addEventListener('click', async () => {
    const fbUrl = document.getElementById('adminFbUrl').value.trim().replace(/\/+$/, '');
    const newPin = document.getElementById('adminNewPin').value.trim();

    const patch = { firebaseDatabaseURL: fbUrl };
    if (newPin) {
      if (newPin.length < 4) {
        showToast('管理者PINは4文字以上で設定してください');
        return;
      }
      const pinHash = await Privacy.hashSecret(newPin, 'HIRO_ADMIN_PIN');
      patch.adminPinHash = pinHash;
      await dbPut('settings/adminPinHash', pinHash);
      if (state.session && state.session.isAdmin) {
        state.session.passphrase = `ADMIN_VAULT_${newPin}`;
        await saveCurrentVault();
        if (state.session.remembered) await persistSession(state.session);
      }
      document.getElementById('adminNewPin').value = '';
    }
    saveSysSettings(patch);
    updateSyncBadge();
    showToast('✅ システム設定を保存しました');
  });

  // =========================================================================
  // Settings Modal (API Key, Password Change + Re-encrypt, Backup)
  // =========================================================================
  function openSettingsModal() {
    document.getElementById('cfgGeminiKey').value = state.vault.apiConfig.apiKey || '';
    document.getElementById('cfgGeminiProxy').value = state.vault.apiConfig.proxyUrl || '';
    const _mSel = document.getElementById('cfgGeminiModel');
    const _curModel = normalizeGeminiModel(state.vault.apiConfig && state.vault.apiConfig.model);
    state.vault.apiConfig.model = _curModel;
    if (![..._mSel.options].some((o) => o.value === _curModel)) {
      const opt = document.createElement('option');
      opt.value = _curModel;
      opt.textContent = `${_curModel}（カスタム）`;
      _mSel.appendChild(opt);
    }
    _mSel.value = _curModel;
    const _pNote = document.getElementById('cfgPersonaNote');
    if (_pNote) _pNote.value = (state.vault.apiConfig && state.vault.apiConfig.personaNote) || '';
    document.getElementById('cfgOtpCode').value = '';
    document.getElementById('cfgNewPw').value = '';
    renderPersonaRulesUI();
    document.getElementById('settingsModal').classList.remove('hidden');
  }
  function closeSettingsModal() {
    document.getElementById('settingsModal').classList.add('hidden');
  }

  document.getElementById('openSettingsBtn').addEventListener('click', openSettingsModal);
  document.getElementById('mobileSettingsBtn').addEventListener('click', openSettingsModal);
  document.getElementById('closeSettingsBtn').addEventListener('click', closeSettingsModal);
  document.getElementById('cancelSettingsBtn').addEventListener('click', closeSettingsModal);
  document.getElementById('logoutBtn').addEventListener('click', logout);
  document.getElementById('mobileLogoutBtn').addEventListener('click', logout);

  document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
    state.vault.apiConfig = {
      apiKey: document.getElementById('cfgGeminiKey').value.trim(),
      proxyUrl: document.getElementById('cfgGeminiProxy').value.trim(),
      model: document.getElementById('cfgGeminiModel').value,
      personaNote: ((document.getElementById('cfgPersonaNote') || {}).value || '').trim(),
      personaRules: Array.isArray(state.vault.apiConfig && state.vault.apiConfig.personaRules) ? state.vault.apiConfig.personaRules : []
    };

    if (!state.session.isAdmin) {
      const otpCode = document.getElementById('cfgOtpCode').value.trim();
      const newPw = document.getElementById('cfgNewPw').value;
      const { data: userRec } = await dbGet(`users/${state.session.loginId}`);
      if (userRec) {
        let userChanged = false;
        if (otpCode) {
          userRec.otpHash = await Privacy.hashSecret(otpCode, `OTP_${state.session.loginId}`);
          userChanged = true;
        }
        if (newPw) {
          if (newPw.length < 6) {
            showToast('新しいパスワードは6文字以上で入力してください');
            return;
          }
          userRec.pwHash = await Privacy.hashSecret(newPw, `USER_${state.session.loginId}`);
          state.session.passphrase = newPw; // Re-encrypt vault with new password
          if (state.session.remembered) await persistSession(state.session);
          userChanged = true;
        }
        if (userChanged) await dbPut(`users/${state.session.loginId}`, userRec);
      }
    }

    await saveCurrentVault();
    closeSettingsModal();
    showToast('✅ 設定を暗号化保存しました');
  });

  // Encrypted Backup Export / Import
  document.getElementById('exportBackupBtn').addEventListener('click', async () => {
    const env = await Privacy.encryptPrivateVault(state.vault, state.session.passphrase);
    const blob = new Blob([JSON.stringify({ app: 'HIRO_AI', loginId: state.session.loginId, encryptedVault: env }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `HIRO_AI_backup_${state.session.loginId}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast('⬇️ 暗号化バックアップファイルを保存しました');
  });

  document.getElementById('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const decrypted = await Privacy.decryptPrivateVault(json.encryptedVault, state.session.passphrase);
      state.vault = { ...createEmptyVault(), ...decrypted };
        if (CommanderOS) CommanderOS.ensureCommanderData(state.vault);
      await saveCurrentVault();
      renderStep1Form();
      renderStep2Page();
      renderReport();
      renderHistory();
      if (CommanderOS) CommanderOS.renderAll();
      showToast('⬆️ 暗号化バックアップを復元しました');
    } catch (err) {
      showToast('復元に失敗しました（同じパスワードで暗号化されたバックアップを選択してください）', 4000);
    }
    e.target.value = '';
  });

  // =========================================================================
  // v4.0 Nakai OS Constraints & Wall-Bouncing Follow-Up Controls
  // =========================================================================
  function getFieldConstraints() {
    const chk = (id) => {
      const el = document.getElementById(id);
      return el ? !!el.checked : true;
    };
    return {
      noGuess: chk('osNoGuess'),
      citePage: chk('osCitePage'),
      askBack: chk('osAskBack'),
      unitStrict: chk('osUnitStrict')
    };
  }

  ['osNoGuess', 'osCitePage', 'osAskBack', 'osUnitStrict'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('change', () => {
        const lbl = el.closest('.os-mini-check');
        if (lbl) lbl.classList.toggle('checked', el.checked);
      });
    }
  });

  document.querySelectorAll('.os-followup-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.followup;
      const tpl = FieldAI.FOLLOWUP_TEMPLATES && FieldAI.FOLLOWUP_TEMPLATES[key];
      if (!tpl) return;
      const qEl = document.getElementById('fieldQuestion');
      if (qEl) {
        qEl.value = tpl.prompt;
        qEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        qEl.focus();
      }
      showToast(`🔄 壁打ち追撃「${tpl.label}」をセットしました！そのまま再実行できます`, 3000);
    });
  });

  const fieldSendVerifyBtn = document.getElementById('fieldSendVerifyBtn');
  if (fieldSendVerifyBtn) {
    fieldSendVerifyBtn.addEventListener('click', () => {
      const docEl = document.getElementById('osGateDocName');
      const qVal = (document.getElementById('fieldQuestion') || {}).value || '';
      if (docEl && !docEl.value.trim() && qVal.trim()) {
        docEl.value = qVal.trim().slice(0, 42);
      }
      switchView('verify');
      if (CommanderOS) CommanderOS.switchSubtab('#view-verify', 'trust');
      showToast('🛡️ 信用度ランク＆7ゲート最終点検画面へ移動しました');
    });
  }

  // =========================================================================
  // Initialization
  // =========================================================================
  ['loginRemember', 'adminRemember'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('change', () => {
        const lbl = el.closest('.os-mini-check');
        if (lbl) lbl.classList.toggle('checked', el.checked);
      });
    }
  });

  function renderAnswerModeBar() {
    const bar = document.getElementById('fieldAnswerModeBar');
    if (!bar || !FieldAI.ANSWER_MODES) return;
    bar.innerHTML = Object.values(FieldAI.ANSWER_MODES).map((m) => `
      <button type="button" class="preset-chip ${m.id === state.fieldAnswerMode ? 'active' : ''}" data-amode="${m.id}">${m.name}</button>
    `).join('');
    bar.querySelectorAll('.preset-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.fieldAnswerMode = btn.dataset.amode;
        renderAnswerModeBar();
        const subBtn = document.getElementById('fieldSubmitBtn');
        if (subBtn && !subBtn.disabled) {
          subBtn.textContent = state.fieldAnswerMode === 'doppelganger'
            ? '🧠 HIRO AI（中井の分身）に聞く'
            : '✨ 実行部隊（AI）で実務解析する';
        }
      });
    });
  }
  function renderAudienceBar() {
    const bar = document.getElementById('fieldAudienceBar');
    if (!bar || !FieldAI.TARGET_AUDIENCES) return;
    bar.innerHTML = Object.values(FieldAI.TARGET_AUDIENCES).map((a) => `
      <button type="button" class="preset-chip ${a.id === state.fieldAudience ? 'active' : ''}" data-aud="${a.id}">${a.name}</button>
    `).join('');
    bar.querySelectorAll('.preset-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.fieldAudience = btn.dataset.aud;
        renderAudienceBar();
      });
    });
  }

  function isAdminSession() {
    return Boolean(state.session && state.session.isAdmin);
  }

  function syncPersonaAdminVisibility() {
    const admin = isAdminSession();
    const trainBox = document.getElementById('personaTrainBox');
    if (trainBox) trainBox.classList.toggle('hidden', !admin);
    const rulesGroup = document.getElementById('cfgPersonaRulesGroup');
    if (rulesGroup) rulesGroup.classList.toggle('hidden', !admin);
    const noteEl = document.getElementById('cfgPersonaNote');
    if (noteEl) {
      const noteGroup = noteEl.closest('.form-group');
      if (noteGroup) noteGroup.classList.toggle('hidden', !admin);
    }
  }

  function renderPersonaRulesUI() {
    syncPersonaAdminVisibility();
    const admin = isAdminSession();
    const rules = Array.isArray(state.vault.apiConfig && state.vault.apiConfig.personaRules)
      ? state.vault.apiConfig.personaRules
      : [];
    const badge = document.getElementById('personaRuleCountBadge');
    if (badge) badge.textContent = `学習ルール ${rules.length}件`;

    const listEl = document.getElementById('cfgPersonaRulesList');
    if (!listEl) return;
    if (!admin) {
      listEl.innerHTML = '';
      return;
    }
    if (rules.length === 0) {
      listEl.innerHTML = '<div style="font-size:12px;color:var(--text-muted);padding:6px 2px;">まだ赤入れ学習ルールはありません。回答画面の下から「俺ならこう言う」を1行登録すると自動で蓄積されます。</div>';
      return;
    }
    listEl.innerHTML = rules.map((r, idx) => `
      <div class="persona-rule-item">
        <span>${idx + 1}. ${esc(r.text || '')}</span>
        <button type="button" class="persona-rule-del" data-ridx="${idx}">削除</button>
      </div>
    `).join('');
    listEl.querySelectorAll('.persona-rule-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!isAdminSession()) {
          showToast('赤入れ学習ルールの削除は管理者のみ可能です', 3000);
          return;
        }
        const i = Number(btn.dataset.ridx);
        if (!Array.isArray(state.vault.apiConfig.personaRules)) return;
        state.vault.apiConfig.personaRules.splice(i, 1);
        await saveCurrentVault();
        renderPersonaRulesUI();
        showToast('学習ルールを削除しました');
      });
    });
  }

  async function addQuickPersonaRule(retryAfter) {
    if (!isAdminSession()) {
      showToast('赤入れ学習の登録は管理者（中井社長）のみ可能です', 3200);
      return;
    }
    const inp = document.getElementById('quickPersonaRuleInput');
    if (!inp) return;
    const text = inp.value.trim();
    if (!text) {
      showToast('「俺ならこう言う」の1行ルールを入力してください');
      inp.focus();
      return;
    }
    if (!state.vault.apiConfig) state.vault.apiConfig = { apiKey: '', proxyUrl: '', model: CFG.geminiModel || 'gemini-3.5-flash-lite', personaNote: '', personaRules: [] };
    if (!Array.isArray(state.vault.apiConfig.personaRules)) state.vault.apiConfig.personaRules = [];
    state.vault.apiConfig.personaRules.unshift({
      id: 'pr_' + Date.now(),
      text,
      createdAt: new Date().toISOString()
    });
    state.vault.apiConfig.personaRules = state.vault.apiConfig.personaRules.slice(0, 30);
    await saveCurrentVault();
    inp.value = '';
    renderPersonaRulesUI();
    showToast('✅ 中井ドッペルゲンガーに覚えさせました（クラウド同期済）', 3200);
    if (retryAfter) {
      const subBtn = document.getElementById('fieldSubmitBtn');
      if (subBtn && !subBtn.disabled) subBtn.click();
    }
  }

  const _saveRuleBtn = document.getElementById('savePersonaRuleBtn');
  if (_saveRuleBtn) _saveRuleBtn.addEventListener('click', () => addQuickPersonaRule(false));
  const _saveRetryBtn = document.getElementById('saveAndRetryRuleBtn');
  if (_saveRetryBtn) _saveRetryBtn.addEventListener('click', () => addQuickPersonaRule(true));

  renderAnswerModeBar();
  renderAudienceBar();
  renderPersonaRulesUI();
  renderPresetBar('fieldPresetBar', state.fieldPreset, (p) => { state.fieldPreset = p; });
  renderPresetBar('comparePresetBar', state.comparePreset, (p) => { state.comparePreset = p; });
  updateSyncBadge();
  tryAutoLogin();

  // Register Service Worker (PWA)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
})();
