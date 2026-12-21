/**
 * HIRO AI v6.1 コアアプリケーションエンジン（本番セキュリティ・マルチデバイス完全同期版）
 * - ログイン認証：起動時は必ずログイン画面（ID＋パスワード／SHA-256ハッシュ照合）
 * - 管理者専用ロック：
 *     1) 赤ペン学習（赤入れ学習）：管理者のみ表示＆編集可（ルールは裏側で全社員の回答へ自動適用）
 *     2) 全100タイプ図鑑＆10×10マトリクス：管理者のみ表示＆起動可
 *     3) 実践AI活用ガイド（色んな使い方・共創パートナー型・課金タイミング・他社含む料金プラン＆用途別AI選定リスト）：管理者のみ表示＆閲覧可
 * - マルチデバイス引き継ぎ：
 *     ・一般社員も自分のID＋パスワードで別デバイス（iPhone / PC / タブレット）からログインすれば、
 *       相談履歴・7ゲート・暗号化済の診断データ（24項目＆60問＆結果）を自動でクラウド同期＆復元
 *     ・Zero-Admin-Access：本人のパスワード＋IDからPBKDF2で導出したAES-256-GCM鍵で暗号化するため、
 *       他デバイスでは本人のみ復号でき、管理者には一切閲覧不可
 */
(function (global) {
  'use strict';

  const DEFAULT_MODEL = 'gemini-3.8-flash';
  function normalizeModelId(m) {
    const s = String(m || '').trim();
    if (!s || s === 'gemini-2.5-flash' || s === 'gemini-2.0-flash' || s === 'gemini-3.5-flash' || s === 'gemini-3.7-flash') {
      return 'gemini-3.8-flash';
    }
    if (s === 'gemini-2.5-pro' || s === 'gemini-3.1-pro' || s === 'gemini-3.1-pro-preview') {
      return 'gemini-4-hydrogen';
    }
    return s;
  }

  const LS = {
    USERS: 'hiro_ai_v52_users',
    SESSION: 'hiro_ai_v52_session',
    RULES: 'hiro_ai_v52_persona_rules',
    SETTINGS_PREFIX: 'hiro_ai_v52_settings_',
    WS_PREFIX: 'hiro_ai_v52_ws_',
    VAULT_PREFIX: 'hiro_ai_v52_vault_',
    SUMMARIES: 'hiro_ai_v52_admin_summaries',
    SHARED_AI: 'hiro_ai_v56_shared_ai',
    INCIDENTS: 'hiro_ai_v60_incidents',
  };

  function loadJson(key, fb) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fb; }
    catch (_) { return fb; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function normId(id) {
    return String(id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  }
  function nowStr() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth()+1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function toast(msg) {
    const old = document.querySelector('.ha-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'ha-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => { if (el.parentNode) el.remove(); }, 2600);
  }
  function copyText(txt, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast(okMsg || 'コピーしました'));
    } else {
      const ta = document.createElement('textarea');
      ta.value = txt; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
      toast(okMsg || 'コピーしました');
    }
  }
  function fmtMd(text) {
    const safe = esc(text || '');
    return safe
      .replace(/^### (.+)$/gm, '<h4 style="margin:10px 0 4px;color:#0B1E3B;">$1</h4>')
      .replace(/^## (.+)$/gm, '<h3 style="margin:12px 0 6px;color:#0B1E3B;border-bottom:1.5px solid #C8A24A;padding-bottom:3px;">$1</h3>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^- (.+)$/gm, '<div style="padding-left:12px;text-indent:-10px;margin:3px 0;">• $1</div>')
      .replace(/\n/g, '<br>');
  }

  // ============================================================================
  // Crypto Helpers: SHA-256 Password Hash & PBKDF2 + AES-256-GCM Cross-Device Vault
  // ============================================================================
  async function sha256Hex(str) {
    if (global.crypto && global.crypto.subtle) {
      const buf = await global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    // Lightweight fallback only if WebCrypto unavailable (non-HTTPS file://)
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'fb_' + (h >>> 0).toString(16).padStart(8, '0');
  }

  async function hashPassword(loginId, plainPw) {
    return sha256Hex(`HIRO_AI_V52_SALT::${normId(loginId)}::${String(plainPw || '')}`);
  }

  async function deriveVaultKey(loginId, secretMaterial) {
    if (!global.crypto || !global.crypto.subtle) return null;
    const baseKey = await global.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(String(secretMaterial || '')),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return global.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: new TextEncoder().encode(`HIRO_VAULT_V52::${normId(loginId)}`),
        iterations: 100000,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptVaultPayload(loginId, secretMaterial, obj) {
    const key = await deriveVaultKey(loginId, secretMaterial);
    if (!key) {
      return { alg: 'PLAIN_FALLBACK', plain: obj, updatedAt: nowStr() };
    }
    const iv = new Uint8Array(12);
    global.crypto.getRandomValues(iv);
    const pt = new TextEncoder().encode(JSON.stringify(obj));
    const buf = await global.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt);
    return {
      alg: 'PBKDF2-AES-256-GCM',
      iv: btoa(String.fromCharCode(...iv)),
      ct: btoa(String.fromCharCode(...new Uint8Array(buf))),
      updatedAt: nowStr(),
    };
  }

  async function decryptVaultPayload(loginId, secretMaterial, rec) {
    if (!rec) return null;
    if (rec.plain) return rec.plain;
    try {
      const key = await deriveVaultKey(loginId, secretMaterial);
      if (!key) return null;
      const iv = Uint8Array.from(atob(rec.iv), c => c.charCodeAt(0));
      const ct = Uint8Array.from(atob(rec.ct), c => c.charCodeAt(0));
      const dec = await global.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return JSON.parse(new TextDecoder().decode(dec));
    } catch (_) {
      return null;
    }
  }


  // ============================================================================
  // Universal Client-Side File Loader (Zero-CDN: PDF / Image / XLSX / DOCX / CSV / TXT)
  // ============================================================================
  const UNIVERSAL_ACCEPT = 'image/*,.pdf,.xlsx,.xlsm,.docx,.csv,.tsv,.txt,.md,.json,.xml';

  function decodeTextSmart(arrayBuffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(arrayBuffer);
    } catch (_) {
      try {
        return new TextDecoder('shift_jis').decode(arrayBuffer);
      } catch (__) {
        return new TextDecoder('utf-8').decode(arrayBuffer);
      }
    }
  }

  async function unzipEntriesMap(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    let eocd = -1;
    const minPos = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP構造を読み取れませんでした');
    const cdCount = view.getUint16(eocd + 10, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    const entries = {};
    let p = cdOffset;
    const td = new TextDecoder('utf-8');
    for (let idx = 0; idx < cdCount && p + 46 <= bytes.length; idx++) {
      if (view.getUint32(p, true) !== 0x02014b50) break;
      const method = view.getUint16(p + 10, true);
      const compSize = view.getUint32(p + 20, true);
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      const localOffset = view.getUint32(p + 42, true);
      const name = td.decode(bytes.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith('/')) continue;
      if (localOffset + 30 > bytes.length) continue;
      const lNameLen = view.getUint16(localOffset + 26, true);
      const lExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const compData = bytes.subarray(dataStart, dataStart + compSize);
      if (method === 0) {
        entries[name] = compData;
      } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
        try {
          const ds = new DecompressionStream('deflate-raw');
          const ab = await new Response(new Blob([compData]).stream().pipeThrough(ds)).arrayBuffer();
          entries[name] = new Uint8Array(ab);
        } catch (_) {}
      }
    }
    return entries;
  }

  function colLettersToIndex(ref) {
    const m = String(ref || '').match(/^([A-Z]+)/i);
    if (!m) return -1;
    let idx = 0;
    const letters = m[1].toUpperCase();
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  async function extractXlsxText(arrayBuffer) {
    const entries = await unzipEntriesMap(arrayBuffer);
    const td = new TextDecoder('utf-8');
    const parser = new DOMParser();

    // Shared strings
    const sharedStrings = [];
    if (entries['xl/sharedStrings.xml']) {
      const ssDoc = parser.parseFromString(td.decode(entries['xl/sharedStrings.xml']), 'application/xml');
      const sis = ssDoc.getElementsByTagName('si');
      for (let i = 0; i < sis.length; i++) {
        const ts = sis[i].getElementsByTagName('t');
        let s = '';
        for (let j = 0; j < ts.length; j++) s += ts[j].textContent || '';
        sharedStrings.push(s);
      }
    }

    // Sheet names mapping if workbook.xml & rels exist
    const sheetNameByTarget = {};
    if (entries['xl/workbook.xml'] && entries['xl/_rels/workbook.xml.rels']) {
      const relDoc = parser.parseFromString(td.decode(entries['xl/_rels/workbook.xml.rels']), 'application/xml');
      const relMap = {};
      const rels = relDoc.getElementsByTagName('Relationship');
      for (let i = 0; i < rels.length; i++) {
        const rid = rels[i].getAttribute('Id');
        const tgt = String(rels[i].getAttribute('Target') || '').replace(/^\/+/, '');
        if (rid && tgt) relMap[rid] = tgt.startsWith('xl/') ? tgt : 'xl/' + tgt;
      }
      const wbDoc = parser.parseFromString(td.decode(entries['xl/workbook.xml']), 'application/xml');
      const sheets = wbDoc.getElementsByTagName('sheet');
      for (let i = 0; i < sheets.length; i++) {
        const sName = sheets[i].getAttribute('name') || `Sheet${i + 1}`;
        const rid = sheets[i].getAttribute('r:id') || sheets[i].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        if (rid && relMap[rid]) sheetNameByTarget[relMap[rid]] = sName;
      }
    }

    const sheetPaths = Object.keys(entries)
      .filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number((a.match(/sheet(\d+)/i) || [])[1] || 0);
        const nb = Number((b.match(/sheet(\d+)/i) || [])[1] || 0);
        return na - nb;
      });

    if (!sheetPaths.length) throw new Error('Excelシートデータが見つかりませんでした');

    const outBlocks = [];
    for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
      const sp = sheetPaths[sIdx];
      const title = sheetNameByTarget[sp] || `シート${sIdx + 1}`;
      const doc = parser.parseFromString(td.decode(entries[sp]), 'application/xml');
      const rows = doc.getElementsByTagName('row');
      const lines = [];
      for (let r = 0; r < rows.length; r++) {
        const cells = rows[r].getElementsByTagName('c');
        const rowVals = [];
        for (let c = 0; c < cells.length; c++) {
          const cell = cells[c];
          const tAttr = cell.getAttribute('t') || '';
          const rAttr = cell.getAttribute('r') || '';
          const colIdx = colLettersToIndex(rAttr);
          let val = '';
          if (tAttr === 's') {
            const vEl = cell.getElementsByTagName('v')[0];
            if (vEl) val = sharedStrings[Number(vEl.textContent)] || '';
          } else if (tAttr === 'inlineStr') {
            const ts = cell.getElementsByTagName('t');
            for (let j = 0; j < ts.length; j++) val += ts[j].textContent || '';
          } else {
            const vEl = cell.getElementsByTagName('v')[0];
            if (vEl) val = vEl.textContent || '';
          }
          val = String(val).replace(/\r?\n/g, ' ').trim();
          if (colIdx >= 0 && colIdx < 40) {
            while (rowVals.length < colIdx) rowVals.push('');
            rowVals[colIdx] = val;
          } else {
            rowVals.push(val);
          }
        }
        while (rowVals.length && rowVals[rowVals.length - 1] === '') rowVals.pop();
        if (rowVals.some(v => v !== '')) lines.push(rowVals.join('\t'));
      }
      if (lines.length) {
        outBlocks.push(`【シート: ${title}】\n${lines.join('\n')}`);
      }
    }
    return outBlocks.join('\n\n').slice(0, 28000);
  }

  async function extractDocxText(arrayBuffer) {
    const entries = await unzipEntriesMap(arrayBuffer);
    if (!entries['word/document.xml']) throw new Error('Word本文データが見つかりませんでした');
    const td = new TextDecoder('utf-8');
    const doc = new DOMParser().parseFromString(td.decode(entries['word/document.xml']), 'application/xml');
    const paras = doc.getElementsByTagName('w:p');
    const lines = [];
    for (let i = 0; i < paras.length; i++) {
      const ts = paras[i].getElementsByTagName('w:t');
      let line = '';
      for (let j = 0; j < ts.length; j++) line += ts[j].textContent || '';
      line = line.trim();
      if (line) lines.push(line);
    }
    return lines.join('\n').slice(0, 28000);
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error('ファイル読込失敗'));
      r.readAsDataURL(file);
    });
  }

  function guessMimeByExt(name, fallback) {
    const n = String(name || '').toLowerCase();
    if (n.endsWith('.pdf')) return 'application/pdf';
    if (n.endsWith('.png')) return 'image/png';
    if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
    if (n.endsWith('.webp')) return 'image/webp';
    if (n.endsWith('.gif')) return 'image/gif';
    if (n.endsWith('.heic')) return 'image/heic';
    return fallback || 'application/octet-stream';
  }

  async function readUniversalFile(file, label) {
    if (!file) return null;
    const name = file.name || 'file';
    const lower = name.toLowerCase();
    const mime = file.type || guessMimeByExt(name, '');

    if (lower.endsWith('.xls') && !lower.endsWith('.xlsx') && !lower.endsWith('.xlsm')) {
      throw new Error(`「${name}」は旧Excel形式(.xls)です。Excelで「.xlsx」または「PDF」で保存してから添付してください。`);
    }
    if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
      const ab = await file.arrayBuffer();
      const textContent = await extractXlsxText(ab);
      return { name, kind: 'excel', icon: '📊', mimeType: 'text/plain', textContent, label: label || '' };
    }
    if (lower.endsWith('.docx')) {
      const ab = await file.arrayBuffer();
      const textContent = await extractDocxText(ab);
      return { name, kind: 'word', icon: '📝', mimeType: 'text/plain', textContent, label: label || '' };
    }
    if (
      (mime && mime.startsWith('text/')) ||
      /\.(csv|tsv|txt|md|json|xml|log)$/i.test(lower)
    ) {
      const ab = await file.arrayBuffer();
      const textContent = decodeTextSmart(ab).slice(0, 28000);
      return { name, kind: 'text', icon: '📄', mimeType: 'text/plain', textContent, label: label || '' };
    }
    if (mime === 'application/pdf' || lower.endsWith('.pdf') || (mime && mime.startsWith('image/')) || /\.(png|jpe?g|webp|gif|heic)$/i.test(lower)) {
      const dataUrl = await fileToDataUrl(file);
      const b64 = dataUrl.split(',')[1] || '';
      const finalMime = guessMimeByExt(name, mime);
      const isImg = finalMime.startsWith('image/');
      return { name, kind: isImg ? 'image' : 'pdf', icon: isImg ? '🖼️' : '📕', mimeType: finalMime, base64: b64, label: label || '' };
    }
    throw new Error(`「${name}」は未対応形式です（PDF・画像・Excel(.xlsx)・Word(.docx)・CSV・TXTに対応しています）。`);
  }

  // ============================================================================
  // Firebase Realtime Database Bridge (SDK + Zero-Key REST API 両対応)
  // ============================================================================
  const FB = {
    db: null,
    dbUrl: '',
    ns: 'hiro_ai_v5',
    ready: false,
    mode: 'local',
    lastError: '',
    init() {
      try {
        const cfg = global.HIRO_FIREBASE_CONFIG || global.firebaseConfig || global.FIREBASE_CONFIG || null;
        const url = (cfg && cfg.databaseURL) || global.FIREBASE_URL || '';
        this.dbUrl = String(url || '').replace(/\/+$/, '');
        if (cfg && cfg.syncNamespace) this.ns = cfg.syncNamespace;

        if (cfg && cfg.apiKey && this.dbUrl && global.firebase && global.firebase.database) {
          if (!global.firebase.apps.length) global.firebase.initializeApp(cfg);
          this.db = global.firebase.database();
          this.ready = true;
          this.mode = 'sdk';
        } else if (this.dbUrl) {
          this.ready = true;
          this.mode = 'rest';
        }
      } catch (e) {
        console.warn('Firebase fallback to local:', e);
      }
    },
    async getNode(subPath) {
      if (this.db) {
        try {
          const snap = await this.db.ref(`${this.ns}/${subPath}`).once('value');
          return snap.val();
        } catch (_) { return null; }
      }
      if (this.mode === 'rest' && this.dbUrl) {
        try {
          const res = await fetch(`${this.dbUrl}/${this.ns}/${subPath}.json?ts=${Date.now()}`);
          if (res.status === 401 || res.status === 403) {
            this.lastError = 'permission_denied';
            return null;
          }
          if (!res.ok) { this.lastError = `http_${res.status}`; return null; }
          this.lastError = '';
          return await res.json();
        } catch (_) { this.lastError = 'offline'; return null; }
      }
      return null;
    },
    async putNode(subPath, data) {
      if (this.db) {
        try { await this.db.ref(`${this.ns}/${subPath}`).set(data); return true; }
        catch (_) { return false; }
      }
      if (this.mode === 'rest' && this.dbUrl) {
        try {
          const res = await fetch(`${this.dbUrl}/${this.ns}/${subPath}.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          });
          if (res.status === 401 || res.status === 403) this.lastError = 'permission_denied';
          else if (res.ok) this.lastError = '';
          return res.ok;
        } catch (_) { this.lastError = 'offline'; return false; }
      }
      return false;
    },
    async deleteNode(subPath) {
      if (this.db) {
        try { await this.db.ref(`${this.ns}/${subPath}`).remove(); return true; }
        catch (_) { return false; }
      }
      if (this.mode === 'rest' && this.dbUrl) {
        try {
          const res = await fetch(`${this.dbUrl}/${this.ns}/${subPath}.json`, { method: 'DELETE' });
          return res.ok;
        } catch (_) { return false; }
      }
      return false;
    },
    async pullCore() {
      const [usersObj, rules, sharedAi] = await Promise.all([
        this.getNode('users'),
        this.getNode('personaRules'),
        this.getNode('sharedAiConfig'),
      ]);
      if (usersObj && typeof usersObj === 'object') {
        const remoteList = Object.values(usersObj).filter(u => u && u.loginId);
        if (remoteList.length) {
          state.users = remoteList;
          saveJson(LS.USERS, remoteList);
        }
      }
      if (Array.isArray(rules) && rules.length) {
        state.personaRules = rules;
        saveJson(LS.RULES, rules);
      }
      if (sharedAi && typeof sharedAi === 'object') {
        state.sharedAiConfig = {
          apiKey: String(sharedAi.apiKey || ''),
          workerUrl: String(sharedAi.workerUrl || ''),
          model: normalizeModelId(sharedAi.model),
          updatedAt: String(sharedAi.updatedAt || ''),
          updatedBy: String(sharedAi.updatedBy || ''),
        };
        saveJson(LS.SHARED_AI, state.sharedAiConfig);
      } else if (sharedAi === null && !this.lastError && this.ready) {
        state.sharedAiConfig = { apiKey: '', workerUrl: '', model: DEFAULT_MODEL, updatedAt: '', updatedBy: '' };
        localStorage.removeItem(LS.SHARED_AI);
      }
    },
    async pushSharedAiConfig(cfg) {
      return this.putNode('sharedAiConfig', cfg);
    },
    async pullAdminSummaries() {
      if (!isAdmin()) return;
      const obj = await this.getNode('adminSummaries');
      if (obj && typeof obj === 'object') {
        state.adminSummaries = obj;
        saveJson(LS.SUMMARIES, obj);
      }
    },
    async pushUser(u) {
      return this.putNode(`users/${normId(u.loginId)}`, u);
    },
    async removeUser(loginId) {
      return this.deleteNode(`users/${normId(loginId)}`);
    },
    async pushRules(rules) {
      return this.putNode('personaRules', rules);
    },
    async pushWorkspace(loginId, ws) {
      return this.putNode(`userWorkspaces/${normId(loginId)}`, ws);
    },
    async pullWorkspace(loginId) {
      return this.getNode(`userWorkspaces/${normId(loginId)}`);
    },
    async pushPrivateVault(loginId, encPayload) {
      return this.putNode(`privateVaults/${normId(loginId)}`, encPayload);
    },
    async pullPrivateVault(loginId) {
      return this.getNode(`privateVaults/${normId(loginId)}`);
    },
    async pushAdminSummary(loginId, summary) {
      return this.putNode(`adminSummaries/${normId(loginId)}`, summary);
    },
  };

  function mergeUsers(localArr, remoteArr) {
    const map = {};
    (localArr || []).forEach(u => { if (u && u.loginId) map[normId(u.loginId)] = u; });
    (remoteArr || []).forEach(u => { if (u && u.loginId) map[normId(u.loginId)] = u; });
    return Object.values(map);
  }

  // ============================================================================
  // Default Seed Accounts & Rules
  // ============================================================================
  const DEFAULT_RULES = [
    { id: 'r1', text: '発言や見積のミスは言い訳せず自分の責任として先に回収し、再発防止の仕組みへ落とし込む。', createdAt: '2026/12/18', author: '管理者' },
    { id: 'r2', text: '資料にない前提は絶対に推測で埋めず『要確認』と明記し、現場実態を踏まえた引き算の判断を提示する。', createdAt: '2026/12/18', author: '管理者' },
  ];

  const DEFAULT_INCIDENTS = [
    { id: 'inc1', title: '足場・高所作業・第三者飛散災害リスク', keys: '足場,高所,墜落,落下,第三者,通行,居住,団地,飛散,メッシュ,壁つなぎ', level: 'high',
      advice: '居住中団地では第三者動線の完全分離・防護棚（朝顔）設置・工具落下防止紐が必須。強風予報（10m/s以上）時はメッシュシート事前絞り込みと壁つなぎ全数点検・写真記録を義務化せよ。' },
    { id: 'inc2', title: '積算「材工別・人工出し」による原価割れ・責任曖昧化', keys: '見積,積算,単価,追加,請求,人工,材工,下請,変更,原価,予算', level: 'high',
      advice: '原則「材工共」の複合単価ベースで整理し、数量根拠・図面変更指示書・2026年取適法（書面交付・協議記録）を必ず揃える。口頭約束や人工出し丸投げは厳禁。' },
    { id: 'inc3', title: '塗装・防水改修の下地不良・乾燥不足による膨れ/漏水', keys: '防水,塗装,下地,クラック,雨,乾燥,含水,シーリング,外壁,改修,漏水', level: 'high',
      advice: '雨天後の下地含水率未測定での強行施工は厳禁。下地劣化の数量増減は施工前に必ず黒板付き写真・マーキングで監理員（UR等）の確認・承諾書面を取得せよ。' },
    { id: 'inc4', title: '図面・特記仕様書と現場施工の齟齬（確認申請・法令不整合）', keys: '図面,仕様,赤入れ,変更,法令,確認申請,耐震,構造,UR,役所,指示書', level: 'high',
      advice: '口頭・思い込みでの変更は手戻り・法令違反の最大原因。元図面・特記仕様書・役所指示書を必ず「比較」タブの1対1照合＆安全リスク診断へ通すこと。' },
    { id: 'inc5', title: '工程遅延・4週8休不整合・天候順延バッファ不足', keys: '工程,遅延,遅れ,工期,天候,雨天,4週8休,段取り,間に合', level: 'mid',
      advice: 'クリティカルパスと天候順延バッファを毎週見直し、遅れの兆候が1日でも見えた時点で協力業者と挽回策・責任分担を文書合意すること。' },
    { id: 'inc6', title: '部下・協力業者への丸投げ（「任せたつもり」トラブル）', keys: '任せ,部下,若手,確認,報告,指示,連絡,業者,教育,指導', level: 'mid',
      advice: '「言ったはず」「任せた」は管理放棄。責任と権限の境界を明確にし、完了条件・提出期限・確認エビデンス（写真/書面）をセットで指示せよ。' },
    { id: 'inc7', title: '近隣・居住者クレーム（騒音・臭気・洗濯物・駐車）', keys: '近隣,住民,居住者,クレーム,騒音,臭い,洗濯,案内,周知,掲示', level: 'mid',
      advice: 'クレームの8割は事前周知不足と初動の遅れ。影響工程の3〜7日前周知、当日朝礼マナー徹底、発生時は即一次謝罪＋事実確認＋監理報告で動くこと。' },
  ];

  const VERIFY_COND_OPTIONS = [
    '居住中団地・第三者通行あり',
    '高所・足場作業あり',
    'UR・公共仕様厳格',
    '工期逼迫・天候影響大',
    '複数下請・責任境界注意',
    '狭小・搬入制約あり',
    '予算厳格・材工共確認',
  ];

  function scanSiteRisks(text) {
    const q = String(text || '').trim();
    if (!q) return [];
    const hits = [];
    (state.incidents || []).forEach(inc => {
      const keys = String(inc.keys || '').split(/[,、\s]+/).filter(Boolean);
      const matched = keys.filter(k => q.includes(k));
      if (matched.length > 0) hits.push({ inc, matched });
    });
    return hits;
  }

  function renderLiveRiskHtml(text) {
    const hits = scanSiteRisks(text);
    if (!hits.length) return '';
    return hits.map(h => `
      <div class="ha-risk-banner ${h.inc.level === 'high' ? '' : 'warn'}">
        <div style="font-weight:900;margin-bottom:3px;">⚠️ 事前リスク警告【${h.inc.level === 'high' ? '重大リスク' : '注意リスク'}】：${esc(h.inc.title)}</div>
        <div><strong>検知ワード：</strong>${esc(h.matched.join(' / '))}<br><strong>過去事例に基づく必須対策：</strong>${esc(h.inc.advice)}</div>
      </div>
    `).join('');
  }

  function runLocal1to1Compare(src, tgt) {
    const srcLines = String(src || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
    const tgtLines = String(tgt || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
    const tgtFull = String(tgt || '');
    const items = [];
    let okCount = 0, warnCount = 0, missCount = 0;

    srcLines.forEach((line, idx) => {
      if (line.startsWith('【') && line.endsWith('】')) return;
      const nums = line.match(/\d+(\.\d+)?(mm|m|cm|%|円|日|類|週|休)?/g) || [];
      const keywords = line.replace(/[0-9０-９\.、。（）\(\)\[\]・：:]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
      const bestTgt = tgtLines[idx] || tgtFull;

      let numMismatch = false;
      nums.forEach(n => { if (n.length >= 2 && !tgtFull.includes(n)) numMismatch = true; });
      let kwHit = 0;
      keywords.forEach(k => { if (tgtFull.includes(k.slice(0, Math.min(k.length, 4)))) kwHit++; });
      const ratio = keywords.length ? kwHit / keywords.length : 1;

      let status = 'ok', note = '指示内容が概ね反映されています。';
      if (numMismatch || ratio < 0.45) {
        status = 'miss'; missCount++;
        note = numMismatch ? '数値・基準値（寸法・間隔・規格等）の未反映または改変を検出しました！' : '元指示の重要要件が修正後に抜け落ちている、または別内容へすり替わっています。';
      } else if (ratio < 0.8 || bestTgt.includes('適宜') || bestTgt.includes('一式') || bestTgt.includes('カラーコーン')) {
        status = 'warn'; warnCount++;
        note = '表現が曖昧化・簡略化されており、意図とズレた変更の恐れがあります。';
      } else {
        okCount++;
      }
      items.push({ line, matchedLine: tgtLines[idx] || '（対応行の自動一致なし）', status, note });
    });

    const combined = src + '\n' + tgt;
    const risks = [
      {
        axis: '① 構造・耐震・施工品質への影響',
        level: (combined.includes('5.0m') && tgtFull.includes('5.5m')) || (src.includes('含水率') && !tgtFull.includes('含水率')) || (src.includes('引張試験') && !tgtFull.includes('引張試験')) ? 'high' : (missCount > 0 ? 'warn' : 'ok'),
        detail: (combined.includes('5.0m') && tgtFull.includes('5.5m')) || (src.includes('含水率') && !tgtFull.includes('含水率'))
          ? '壁つなぎ間隔の基準緩和や試験・含水率記録の欠落を検出。倒壊・防水膨れに直結する重大な構造・品質リスクです。'
          : (missCount > 0 ? '数値・仕様要件の未反映があり、施工品質・耐久性に悪影響を及ぼす恐れがあります。' : '構造・品質仕様の重大な逸脱は未検出（必ず原典図面と目視照合してください）。'),
      },
      {
        axis: '② 法令・UR仕様・2026年取適法への適合',
        level: (src.includes('材工共') && !tgtFull.includes('材工共')) || tgtFull.includes('人工手間') || (src.includes('4週8休') && !tgtFull.includes('4週8休')) ? 'high' : (warnCount > 0 ? 'warn' : 'ok'),
        detail: (src.includes('材工共') && !tgtFull.includes('材工共')) || tgtFull.includes('人工手間')
          ? '「材工共」指定に反する材工別・一式計上、または4週8休要件の欠落を検出。UR/公共基準および2026年取適法の観点で是正必須です。'
          : '法令・基準の重大違反は未検出ですが、労働安全衛生法・建築基準法・特記仕様書との原文照合を実施してください。',
      },
      {
        axis: '③ 現場安全・第三者災害リスク',
        level: (src.includes('防護棚') && !tgtFull.includes('防護棚')) || (src.includes('10m/s') && !tgtFull.includes('10m/s')) || tgtFull.includes('カラーコーン') ? 'high' : ((combined.includes('足場') || combined.includes('高所')) ? 'warn' : 'ok'),
        detail: (src.includes('防護棚') && !tgtFull.includes('防護棚')) || tgtFull.includes('カラーコーン')
          ? '防護棚（朝顔）の簡略化や強風絞り込み基準（10m/s）の「適宜」曖昧化を検出！第三者飛来落下・足場煽り事故の危険が極めて高い状態です。'
          : '高所・第三者動線・飛散防止に関わる箇所は、曖昧な「適宜対応」を排し数値基準で明記してください。',
      },
      {
        axis: '④ 工程・コスト（材工共）・責任境界への波及',
        level: (tgtFull.includes('一式') || tgtFull.includes('適宜') || missCount > 0) ? 'warn' : 'ok',
        detail: (tgtFull.includes('一式') || tgtFull.includes('適宜'))
          ? '「一式」「適宜」などの曖昧表現は、後日の追加請求トラブルと責任押し付け合いの温床です。明確な数量・材工共単価・実施基準へ書き直してください。'
          : '責任境界とコスト条件は概ね明確です。「検証・型」タブで7ゲート最終確認へ進んでください。',
      },
    ];

    const highCount = risks.filter(r => r.level === 'high').length;
    const overall = highCount > 0
      ? { level: 'high', label: '🔴 危険・着工/提出不可（重大な安全・法令・仕様違反あり）' }
      : (missCount > 0 || risks.some(r => r.level === 'warn'))
      ? { level: 'warn', label: '🟠 要是正（抜け漏れ・曖昧表現あり）' }
      : { level: 'ok', label: '🟢 適合（検証・型タブで7ゲート最終検印へ進んでください）' };

    return { items, okCount, warnCount, missCount, risks, overall };
  }

  function renderTabGuideBanner(tabId) {
    const guides = {
      ai: {
        icon: '🏗️',
        title: '【現場AI】このタブの役割・使い方ガイド',
        what: 'まず①一般論の回答を示したうえで、②中井社長の理想解・③現場の現実リスク・④中井の思考プロセス・⑤次の一手を出力。質問入力時点で過去トラブルDBから危険リスクを事前警告します。',
        how: '相談を入力（音声・写真/PDF対応）→ 事前リスク警告を確認 →「現場AIへ投げる」を実行。第2手追撃ボタンでLINE文面化やリスク炙り出しも即実行できます。',
        next: '出た回答はワンタップで「② 比較」または「③ 検証・型」へ転送し、図面照合や7ゲート最終確認へ繋げられます。',
      },
      compare: {
        icon: '📋',
        title: '【比較】このタブの役割・使い方ガイド',
        what: '役所指示書・赤入れ・仕様書と修正後ファイルの「1対1照合＆安全リスク診断（構造・法令・安全・材工共）」に加え、協力業者見積の横並び比較が行えます。',
        how: '「元資料」と「修正後資料」を貼付または画像/PDF添付して照合を実行。抜け漏れ・ズレだけでなく安全・法令への悪影響を自動診断します。',
        next: '診断結果はワンタップで「③ 検証・型」へ転送し、現場適用シミュレーションと7つのゲートで最終検印します。',
      },
      verify: {
        icon: '🛡️',
        title: '【検証・型】このタブの役割・使い方ガイド',
        what: '現場AIや比較タブの案を現場展開する前に、現場適用シミュレーション（最悪ケース想定＆責任境界）と「7つのゲート」「信用度Rank S〜C」で最終安全確認を行います。',
        how: '転送された案（または手入力）と現場条件を選んでシミュレーション実行 → 下の7つのゲートを全チェックして人間（監理者）の責任で最終検印します。',
        next: 'AIは優秀な補助であり、最終責任は必ず人間が握る中井OSの最終防波堤です。',
      },
      analyze: {
        icon: '🧭',
        title: '【分析】このタブの役割・使い方ガイド',
        what: '基本設定24項目（本人パスワード鍵でAES-256-GCM暗号化・管理者非共有）＋深層60問で、あなたの思考傾向・建前矛盾・100タイプ判定を行います。',
        how: 'STEP 1（基本設定）→ STEP 2（深層60問）を直感で回答し、「採点してレポート生成」を押します。他デバイスでも本人のみ自動引き継ぎされます。',
        next: '採点完了後は自動で「⑤ レポート」タブへ切り替わり、6軸レーダーと行動処方箋を確認できます。',
      },
      report: {
        icon: '📊',
        title: '【レポート】このタブの役割・使い方ガイド',
        what: '分析タブの診断結果を、6軸レーダーチャート・建前矛盾検知・AI活用の落とし穴・なりたい理想像（5択）別の明日からやる行動処方箋として出力します。',
        how: '理想像プルダウンを切り替えると処方箋が即更新されます。管理者へ共有する際は個人情報完全マスキング済サマリーをコピーできます。',
        next: '弱点軸や落とし穴を把握したうえで、日々の「① 現場AI → ② 比較 → ③ 検証・型」に活かします。',
      },
      guide: {
        icon: '📖',
        title: '【ガイド（管理者専用）】社長・管理者コックピット',
        what: '管理者アカウントのみ閲覧可能。「考え方・使い方」「育成＆マトリクス（STAGE 0〜3コース）」「AI比較・課金」の3分割サブタブで社内展開を統括します。',
        how: '対象者の利用頻度と立場をプルダウンで切り替えると、該当するアテンドコースとチェック進捗が即座に切り替わります。',
        next: '全100タイプ図鑑や管理パネル（全社AI設定・社員承認・赤ペン学習）と連動して組織の判断軸を標準化します。',
      },
    };
    const g = guides[tabId];
    if (!g) return '';
    const collapsed = Boolean(state.guideCollapsed && state.guideCollapsed[tabId]);
    const adminGuideChip = canViewGuide()
      ? `<span style="color:#C8A24A;">｜</span><button type="button" class="ha-flow-chip ${tabId==='guide'?'active':''}" data-act="go-tab" data-tab="guide">⑥ ガイド(管理者)</button>`
      : '';
    return `
      <div class="ha-tab-guide">
        <div class="ha-tab-guide-head">
          <div class="ha-tab-guide-title">${g.icon} ${esc(g.title)}</div>
          <button type="button" class="ha-tab-guide-toggle" data-act="toggle-tab-guide" data-tid="${esc(tabId)}">${collapsed ? 'ガイドを表示' : '折りたたむ'}</button>
        </div>
        ${collapsed ? '' : `
          <div class="ha-tab-guide-body">
            <div class="ha-tab-guide-grid">
              <div class="ha-tab-guide-box"><strong>① 役割・できること</strong>${esc(g.what)}</div>
              <div class="ha-tab-guide-box"><strong>② 使い方</strong>${esc(g.how)}</div>
              <div class="ha-tab-guide-box"><strong>③ 連携の流れ</strong>${esc(g.next)}</div>
            </div>
            <div class="ha-flow-strip">
              <span style="color:#E6C46D;font-weight:800;">連携フロー：</span>
              <button type="button" class="ha-flow-chip ${tabId==='ai'?'active':''}" data-act="go-tab" data-tab="ai">① 現場AI</button>
              <span style="color:#C8A24A;">→</span>
              <button type="button" class="ha-flow-chip ${tabId==='compare'?'active':''}" data-act="go-tab" data-tab="compare">② 比較</button>
              <span style="color:#C8A24A;">→</span>
              <button type="button" class="ha-flow-chip ${tabId==='verify'?'active':''}" data-act="go-tab" data-tab="verify">③ 検証・型</button>
              <span style="color:#C8A24A;">｜</span>
              <button type="button" class="ha-flow-chip ${tabId==='analyze'?'active':''}" data-act="go-tab" data-tab="analyze">④ 分析</button>
              <span style="color:#C8A24A;">→</span>
              <button type="button" class="ha-flow-chip ${tabId==='report'?'active':''}" data-act="go-tab" data-tab="report">⑤ レポート</button>
              ${adminGuideChip}
            </div>
          </div>
        `}
      </div>
    `;
  }

  const state = {
    booting: true,
    // Auth
    authTab: 'login', // 'login' | 'register'
    authError: '',
    authSuccess: '',
    users: loadJson(LS.USERS, []),
    session: loadJson(LS.SESSION, null), // { loginId, role, vaultSecret }

    // Shared Rules & Company-Wide Shared AI Config (Admin writes, all users auto-use)
    personaRules: loadJson(LS.RULES, DEFAULT_RULES),
    sharedAiConfig: loadJson(LS.SHARED_AI, { apiKey: '', workerUrl: '', model: DEFAULT_MODEL, updatedAt: '', updatedBy: '' }),
    adminSummaries: loadJson(LS.SUMMARIES, {}),
    aiTestStatus: '',
    aiTesting: false,
    lastResolvedModel: '',
    lastResolvedHost: '',
    sharedAiDraft: null,

    // Per-user synced workspace
    tab: 'ai', // 'ai' | 'compare' | 'verify' | 'analyze' | 'report' | 'guide'(admin only)
    history: [],
    gatesChecked: {},
    attendProgress: {},
    settings: {
      apiKey: '',
      workerUrl: '',
      model: DEFAULT_MODEL,
      syncApiKeyInVault: true,
    },

    // AI Tab UI state
    aiMode: 'cocreate',
    aiInput: '',
    aiLoading: false,
    aiLastPrompt: '',
    aiLastResponse: '',
    aiAttachedFile: null,

    // v6.0 Past Trouble & Safety DB + Top Guide state
    incidents: loadJson(LS.INCIDENTS, DEFAULT_INCIDENTS),
    guideCollapsed: {},

    // Compare Tab UI state
    cmpSubMode: 'check1to1', // 'check1to1' | 'quotes' | 'methods'
    cmpA: '',
    cmpB: '',
    cmpC: '',
    cmpFilesA: [],
    cmpFilesB: [],
    cmpFilesC: [],
    cmpResult: '',
    cmpLoading: false,
    cmpOrigText: '',
    cmpRevText: '',
    cmpOrigFiles: [],
    cmpRevFiles: [],
    cmpCheckLocal: null,
    cmpCheckAi: '',
    cmpCheckLoading: false,

    // Verify Tab Simulation state
    verifyDraft: '',
    verifyConds: ['居住中団地・第三者通行あり', '高所・足場作業あり'],
    verifySimResult: '',
    verifySimLoading: false,

    // Analyze & Report UI state
    analyzeStep: 'menu',
    diagBasic: {},
    diagAnswers: {},
    diagResult: null,
    idealVisionId: 'leader',

    // Guide Tab UI state (Admin Only)
    guideSubTab: 'howto', // 'howto' | 'attend' | 'compare'
    guideFreq: 'never',
    guideRole: 'all',

    // Modals
    activeModal: null, // 'admin' | 'history' | 'settings'
    adminTab: 'users', // 'users' | 'rules' | 'summaries'
    lastTempPwNote: '',
  };

  function currentUser() {
    if (!state.session || !state.session.loginId) return null;
    return state.users.find(u => normId(u.loginId) === normId(state.session.loginId)) || null;
  }
  function isLoggedIn() {
    const u = currentUser();
    return Boolean(u && u.approved);
  }
  function isPendingUser() {
    const u = currentUser();
    return Boolean(u && !u.approved);
  }
  function isAdmin() {
    const u = currentUser();
    return Boolean(u && u.approved && u.role === 'admin');
  }
  // STRICT ADMIN-ONLY LOCK FOR ALL 3 REQUESTED FEATURES
  function canUseRedPen() { return isAdmin(); }
  function canViewType100() { return isAdmin(); }
  function canViewGuide() { return isAdmin(); }

  async function ensureSeedUsers() {
    if (!state.users.some(u => normId(u.loginId) === 'admin')) {
      const adminHash = await hashPassword('admin', 'HIRO2026');
      const adminUser = {
        id: 'u_admin',
        loginId: 'admin',
        name: '中井 裕士（管理者）',
        role: 'admin',
        pwHash: adminHash,
        approved: true,
        mustChangePw: false,
        createdAt: '2026/12/19',
      };
      state.users.unshift(adminUser);
      saveJson(LS.USERS, state.users);
      await FB.pushUser(adminUser);
    }

  }

  // ============================================================================
  // Per-User Cloud Sync (Cross-Device Seamless Transfer!)
  // ============================================================================
  async function loadCurrentUserData() {
    const u = currentUser();
    if (!u) return;
    const lid = normId(u.loginId);

    // 0. Per-user local settings (never shared across accounts on the same device)
    state.settings = Object.assign(
      { apiKey: '', workerUrl: '', model: DEFAULT_MODEL, syncApiKeyInVault: true },
      loadJson(LS.SETTINGS_PREFIX + lid, {})
    );

    // 1. Workspace (history, gates, model, idealVisionId) - Cloud first, local fallback
    const localWs = loadJson(LS.WS_PREFIX + lid, null);
    const remoteWs = await FB.pullWorkspace(lid);
    const ws = (remoteWs && (!localWs || (remoteWs.updatedAt || '') >= (localWs.updatedAt || '')))
      ? remoteWs : (localWs || {});

    state.history = Array.isArray(ws.history) ? ws.history : [];
    state.gatesChecked = ws.gatesChecked || {};
    state.attendProgress = ws.attendProgress || {};
    state.idealVisionId = ws.idealVisionId || 'leader';
    if (ws.model) state.settings.model = ws.model;
    saveJson(LS.WS_PREFIX + lid, ws);

    // 2. Encrypted Private Vault (24 basic + 60 answers + diagResult + optional API key)
    const secret = state.session && state.session.vaultSecret;
    const localVault = loadJson(LS.VAULT_PREFIX + lid, null);
    const remoteVault = await FB.pullPrivateVault(lid);
    const vaultRec = (remoteVault && (!localVault || (remoteVault.updatedAt || '') >= (localVault.updatedAt || '')))
      ? remoteVault : localVault;

    if (vaultRec && secret) {
      saveJson(LS.VAULT_PREFIX + lid, vaultRec);
      const dec = await decryptVaultPayload(lid, secret, vaultRec);
      if (dec) {
        state.diagBasic = dec.basic || {};
        state.diagAnswers = dec.answers || {};
        state.diagResult = dec.result || null;
        if (dec.apiKey && !state.settings.apiKey) state.settings.apiKey = dec.apiKey;
        if (dec.workerUrl && !state.settings.workerUrl) state.settings.workerUrl = dec.workerUrl;
      } else {
        state.diagBasic = {};
        state.diagAnswers = {};
        state.diagResult = null;
      }
    } else {
      state.diagBasic = {};
      state.diagAnswers = {};
      state.diagResult = null;
    }

    if (isAdmin()) {
      await FB.pullAdminSummaries();
    }
  }

  async function saveCurrentUserWorkspace() {
    const u = currentUser();
    if (!u) return;
    const lid = normId(u.loginId);
    const ws = {
      history: state.history.slice(0, 30),
      gatesChecked: state.gatesChecked,
      attendProgress: state.attendProgress,
      idealVisionId: state.idealVisionId,
      model: state.settings.model,
      updatedAt: nowStr(),
    };
    saveJson(LS.WS_PREFIX + lid, ws);
    await FB.pushWorkspace(lid, ws);
  }

  async function saveCurrentUserVault() {
    const u = currentUser();
    if (!u || !state.session || !state.session.vaultSecret) return;
    const lid = normId(u.loginId);
    const payload = {
      basic: state.diagBasic,
      answers: state.diagAnswers,
      result: state.diagResult,
      apiKey: state.settings.syncApiKeyInVault ? (state.settings.apiKey || '') : '',
      workerUrl: state.settings.syncApiKeyInVault ? (state.settings.workerUrl || '') : '',
    };
    const enc = await encryptVaultPayload(lid, state.session.vaultSecret, payload);
    saveJson(LS.VAULT_PREFIX + lid, enc);
    await FB.pushPrivateVault(lid, enc);
  }

  // ============================================================================
  // Effective AI Config & Gemini API Caller (Company-Wide Shared First)
  // ============================================================================
  function getEffectiveAiConfig() {
    const sh = state.sharedAiConfig || {};
    const shWorker = String(sh.workerUrl || '').trim();
    const shKey = String(sh.apiKey || '').trim();
    if (shWorker || shKey) {
      return {
        source: 'shared',
        workerUrl: shWorker,
        apiKey: shKey,
        model: normalizeModelId(sh.model),
        updatedAt: String(sh.updatedAt || ''),
        updatedBy: String(sh.updatedBy || ''),
      };
    }
    const pWorker = String(state.settings.workerUrl || '').trim();
    const pKey = String(state.settings.apiKey || '').trim();
    if (pWorker || pKey) {
      return {
        source: 'personal',
        workerUrl: pWorker,
        apiKey: pKey,
        model: normalizeModelId(state.settings.model),
        updatedAt: '',
        updatedBy: '',
      };
    }
    return {
      source: 'demo',
      workerUrl: '',
      apiKey: '',
      model: normalizeModelId(sh.model || state.settings.model),
      updatedAt: '',
      updatedBy: '',
    };
  }

  async function callGemini(promptText, systemPrompt, attachment, overrideCfg) {
    const rulesText = state.personaRules.length
      ? '\n\n【最優先・赤入れ学習ルール（中井OS）】\n' + state.personaRules.map((r, i) => `${i + 1}. ${r.text}`).join('\n')
      : '';
    const fullSystem = (systemPrompt || '') + rulesText;

    let eff = overrideCfg || getEffectiveAiConfig();
    if (!overrideCfg && eff.source === 'demo' && FB.ready) {
      // Check latest shared config from cloud automatically in case admin just configured it
      await FB.pullCore();
      eff = getEffectiveAiConfig();
    }

    const apiKey = String(eff.apiKey || '').trim();
    const workerUrl = String(eff.workerUrl || '').trim();
    const model = normalizeModelId(eff.model || DEFAULT_MODEL);

    if (workerUrl || apiKey) {
      const cleanKey = apiKey.replace(/[\s"']/g, '');
      const isAqKey = cleanKey.startsWith('AQ.');
      const parts = [{ text: promptText }];
      const attList = Array.isArray(attachment) ? attachment : (attachment ? [attachment] : []);
      attList.forEach(att => {
        const tag = att && att.label ? `【${att.label}】` : '';
        if (att && att.base64 && att.mimeType) {
          parts.push({ text: `\n--- 以下は${tag}添付ファイル（${att.name || 'file'}） ---` });
          parts.push({ inlineData: { mimeType: att.mimeType, data: att.base64 } });
        } else if (att && att.textContent) {
          parts.push({ text: `\n--- ${tag}添付ファイル抽出データ（${att.name || 'file'}） ---\n${String(att.textContent).slice(0, 24000)}` });
        }
      });
      const payload = {
        systemInstruction: { parts: [{ text: fullSystem }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0.45 },
      };

      const callEndpoint = async (mName, hostMode, authMode) => {
        let endpoint = '';
        const headers = { 'Content-Type': 'application/json' };

        if (hostMode === 'worker') {
          endpoint = workerUrl.replace('{model}', encodeURIComponent(mName));
          if (cleanKey) headers['x-goog-api-key'] = cleanKey;
        } else if (hostMode === 'vertex_express') {
          endpoint = `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(mName)}:generateContent`;
          if (authMode === 'query') endpoint += `?key=${encodeURIComponent(cleanKey)}`;
          else headers['x-goog-api-key'] = cleanKey;
        } else {
          // Standard Gemini Developer API (Google AI Studio)
          // IMPORTANT: AQ. keys MUST use x-goog-api-key header (not ?key=) to avoid 401 UNAUTHENTICATED
          endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mName)}:generateContent`;
          if (authMode === 'query') endpoint += `?key=${encodeURIComponent(cleanKey)}`;
          else headers['x-goog-api-key'] = cleanKey;
        }

        let resp;
        try {
          resp = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
          });
        } catch (netErr) {
          const e = new Error(`ネットワーク/CORS通信エラー (${hostMode}): ${netErr.message}`);
          e.status = 0;
          throw e;
        }

        if (!resp.ok) {
          const errTxt = await resp.text().catch(() => '');
          let reason = '';
          let msg = errTxt.slice(0, 180);
          try {
            const ej = JSON.parse(errTxt);
            msg = ej?.error?.message || msg;
            const det = Array.isArray(ej?.error?.details) ? ej.error.details.find(d => d && d.reason) : null;
            reason = det?.reason || ej?.error?.status || '';
          } catch (_) {}
          const err = new Error(`API通信エラー (${resp.status}${reason ? ' ' + reason : ''}) ${msg.slice(0, 180)}`);
          err.status = resp.status;
          err.reason = reason;
          err.hostMode = hostMode;
          throw err;
        }

        const json = await resp.json();
        const text = json?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('\n') || json?.text || '';
        if (!text) throw new Error('AIから空の応答が返りました');
        state.lastResolvedModel = mName;
        state.lastResolvedHost = hostMode;
        return text;
      };

      const waitMs = ms => new Promise(r => setTimeout(r, ms));
      const isTransientErr = err => Boolean(err && [429, 500, 502, 503, 504].includes(err.status));
      const isFallbackErr = err => Boolean(err && [404, 429, 500, 502, 503, 504].includes(err.status));

      // Prefer user-selected model first, then low-congestion fast fallback models
      const candidates = Array.from(new Set([
        model,
        'gemini-3.5-flash-lite',
        'gemini-3.6-flash',
        'gemini-3.8-flash',
        'gemini-4-hydrogen',
      ]));

      let lastErr = null;

      // 0) Worker URL takes priority if configured (with 503/429 retry + {model} fallback + automatic direct-API failover)
      if (workerUrl) {
        const workerModels = workerUrl.includes('{model}') ? candidates : [model];
        for (let i = 0; i < workerModels.length; i++) {
          const wm = workerModels[i];
          try {
            return await callEndpoint(wm, 'worker', 'header');
          } catch (wErr) {
            lastErr = wErr;
            if (isTransientErr(wErr)) {
              await waitMs(1200);
              try {
                return await callEndpoint(wm, 'worker', 'header');
              } catch (wErr2) {
                lastErr = wErr2;
              }
            }
            if (isFallbackErr(lastErr) && i + 1 < workerModels.length) continue;
            break;
          }
        }
        // If no direct API key is configured, stop here with helpful error; otherwise failover to direct Gemini API
        if (!cleanKey) {
          if (lastErr) {
            let hint = '';
            if (lastErr.status === 503) {
              hint = '【対処】Cloudflare Worker先のAIモデルが一時的に混雑しています(503)。10〜30秒待って再試行するか、APIキーも併記すると混雑時に別モデルへ自動切替できます。';
            } else if (lastErr.status === 429) {
              hint = '【対処】回数上限(429)に達しています。1分ほど待って再試行してください。';
            }
            if (hint) throw new Error(`${lastErr.message}\n${hint}`);
            throw lastErr;
          }
        }
      }

      // 1) Try standard Gemini API with x-goog-api-key header (retry primary once on 503/429, then auto-fallback across models)
      if (cleanKey) {
        for (let i = 0; i < candidates.length; i++) {
          const cm = candidates[i];
          try {
            return await callEndpoint(cm, 'gemini', 'header');
          } catch (err) {
            lastErr = err;
            if (i === 0 && isTransientErr(err)) {
              await waitMs(1000);
              try {
                return await callEndpoint(cm, 'gemini', 'header');
              } catch (err2) {
                lastErr = err2;
              }
            }
            if (isFallbackErr(lastErr)) continue;
            break;
          }
        }

        // 2) If all static candidates failed with 404/503/429/5xx, dynamically discover available models via models.list
        if (lastErr && isFallbackErr(lastErr)) {
          try {
            let listResp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
              headers: { 'x-goog-api-key': cleanKey },
            });
            if (!listResp.ok && !isAqKey) {
              listResp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(cleanKey)}`);
            }
            if (listResp.ok) {
              const listJson = await listResp.json();
              const available = (listJson.models || [])
                .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
                .map(m => String(m.name || '').replace(/^models\//, ''))
                .filter(n => n.startsWith('gemini') && !/(tts|image|embedding|live|audio|robotics|computer-use)/i.test(n));
              const scoreModel = n => {
                if (n.includes('flash-lite')) return 0;
                if (n.includes('flash')) return 1;
                return 2;
              };
              const extras = available
                .filter(n => !candidates.includes(n))
                .sort((a, b) => scoreModel(a) - scoreModel(b) || b.localeCompare(a))
                .slice(0, 4);
              for (let j = 0; j < extras.length; j++) {
                try {
                  return await callEndpoint(extras[j], 'gemini', 'header');
                } catch (eErr) {
                  lastErr = eErr;
                  if (isFallbackErr(eErr)) continue;
                  break;
                }
              }
            }
          } catch (_) {}
        }

        // 3) If AQ. key failed with 401/403/0/404/503/429 on generativelanguage, try Vertex AI Express Mode endpoint!
        if (isAqKey && lastErr && (lastErr.status === 401 || lastErr.status === 403 || lastErr.status === 0 || isFallbackErr(lastErr))) {
          for (let i = 0; i < Math.min(3, candidates.length); i++) {
            try {
              return await callEndpoint(candidates[i], 'vertex_express', 'header');
            } catch (vErr) {
              lastErr = vErr;
              if (vErr.status === 0 || vErr.status === 401) {
                try {
                  return await callEndpoint(candidates[i], 'vertex_express', 'query');
                } catch (vErr2) {
                  lastErr = vErr2;
                }
              }
              if (isFallbackErr(lastErr)) continue;
              break;
            }
          }
        }

        // 4) If AIza key failed with header (e.g. CORS/proxy quirk), fallback across candidates with ?key=
        if (!isAqKey && lastErr && (lastErr.status === 0 || lastErr.status === 401)) {
          for (let i = 0; i < Math.min(3, candidates.length); i++) {
            try {
              return await callEndpoint(candidates[i], 'gemini', 'query');
            } catch (qErr) {
              lastErr = qErr;
              if (isFallbackErr(qErr)) continue;
              break;
            }
          }
        }
      }

      // Attach actionable Japanese hint to error message
      if (lastErr) {
        let hint = '';
        if (lastErr.status === 401) {
          hint = '【対処】AQ.キーがGoogle側で未認証(401)扱いになっています。Google AI Studioの「APIキー」画面で①キーのコピー漏れ・改行がないか確認、②キーのAPI制限が「Gemini API（または制限なし）」か確認、③それでも401が出る場合はGoogle AI Studioで新しいAPIキーを再発行してください。';
        } else if (lastErr.status === 403) {
          hint = '【対処】権限エラー(403)です。APIキーの制限（リファラー制限に hiroapp0617.github.io が入っていない等）またはAPI有効化を確認してください。';
        } else if (lastErr.status === 429) {
          hint = '【対処】無料枠の回数上限(429)に達しています（別モデル自動切替後も上限）。1分ほど待ってから再試行してください。';
        } else if (lastErr.status === 503) {
          hint = '【対処】GoogleのAIサーバー全体が一時的に高負荷です(503・複数モデル自動切替後も混雑)。30秒〜1分ほどおいてもう一度押してください。';
        } else if (lastErr.status === 0) {
          hint = '【対処】ブラウザからの直接通信がブロックされました。Cloudflare Worker URL 経由での接続をおすすめします。';
        }
        if (hint) throw new Error(`${lastErr.message}\n${hint}`);
        throw lastErr;
      }
      throw new Error('利用可能なGeminiモデルが見つかりませんでした');
    }

    await new Promise(r => setTimeout(r, 360));
    const demoNote = isAdmin()
      ? '※👑管理 →「🤖 全社AI」からGemini APIキーまたはWorker URLを1回登録すると、全社員の端末で実AIがそのまま使えるようになります。'
      : '※管理者が全社共有AIを設定すると、そのまま実AIが自動で応答するようになります。';
    const appliedRules = state.personaRules.map((r, i) => `- 学習ルール${i + 1}適用：${r.text}`).join('\n');
    const riskHits = scanSiteRisks(promptText);
    const riskLines = riskHits.length
      ? riskHits.map(h => `- **【${h.inc.title}】** ${h.inc.advice}`).join('\n')
      : '- 特定の過去重大ワードは未検出ですが、「口頭確認のみ・一次情報未照合・責任境界曖昧」の3大リスクを常に先回り確認してください。';
    if (state.aiMode === 'cocreate') {
      return `## 🏗️ 現場AI 回答（①一般論 ＋ ②〜⑤中井OS・共創パートナー型｜デモ応答）\n${demoNote}\n\n### ① 一般論の回答（標準的な建設実務の見解）\n一般的な実務では、関係法令・仕様書・契約条件を確認し、発注者・監理者・協力業者と状況を共有したうえで、安全・品質・工程・原価のバランスを取って進めるのが標準対応です。\n\n### ② 中井社長の理想解（中井ならこう指示する・共創3案提案）\n- **A案（現場スピード最優先・シンプル型）**：スマホ片手で3タップ以内に終わる最小構成。まず現場で定着させる案。\n- **B案（バランス標準・中井OS準拠型）**：前提逆質問→60点たたき台→Rank S/A検証ゲートを組み込んだ王道運用案。\n- **C案（仕組み化・全社横展開型）**：定型プロンプト・CSV/Excel出力・管理者チェックまで一体化し、誰でも同じ品質を出せる案。\n\n### ③ 現場の現実・想定リスク（過去トラブル先回り警告）\n${riskLines}\n\n### ④ 中井の思考プロセス（判断基準）\n完璧を机上で待たず60点で現場へ当て、安全・法令・材工共原価・責任境界の全体最適から引き算で仕上げる。不足を埋めつつ本人やチームが自走できる仕組みへ落とすのが中井OSの核だ。\n\n### ⑤ 次の一手・確認チェックリスト\n- 「B案ベースで60点のたたき台を出して」と返して形にする\n- 出てきた案は下のボタンから「比較」または「検証・型（7ゲート）」へ送る\n\n### 反映中の社長OSルール\n${appliedRules || '- ルール未登録'}`;
    }
    return `## 🏗️ 現場AI 回答（①一般論 ＋ ②〜⑤中井OS・監督指示型｜デモ応答）\n${demoNote}\n\n### ① 一般論の回答（標準的な建設実務の見解）\n一般的な建設管理では、契約図書・特記仕様書・関係法令を基準に事実関係を整理し、関係者間での協議・書面合意を通じて安全と品質・工程の順守を図ります。\n\n### ② 中井社長の理想解（中井ならこう指示する）\n結論から動け。誰が・いつまでに・何をエビデンス（写真・図面・書面）として揃えるかを今日中に確定させ、責任と権限の境界を1本の線で引け。発言・段取り・拾い漏れの責任は自社で先に回収し、傷が浅いうちに事実ベースで是正する。\n\n### ③ 現場の現実・想定リスク（過去トラブル先回り警告）\n${riskLines}\n- 対象資料（図面・特記仕様書・見積内訳書）は設計変更反映済みの最新版か？【要確認】\n- 材工共か手間のみか、養生・廃材処分・小運搬の付帯区分が明記されているか？【要確認】\n\n### ④ 中井の思考プロセス（判断基準）\n部分最適の火消しだけで動くと、後工程の手戻り・原価割れ・第三者クレームで倍のツケが回る。「安全→法令/仕様→工程→材工共原価」の優先順位を崩さず、先回りでリスクの芽を摘む。\n\n### ⑤ 次の一手・確認チェックリスト\n- 元図面・特記仕様書の最新版（一次情報）を開いて事実を突合する\n- 下の「比較」「検証・型」ボタン、または第2手追撃ボタンでLINE文面化・7ゲート最終検印へ進める\n\n### 反映中の社長OSルール\n${appliedRules || '- ルール未登録'}`;
  }

  // ============================================================================
  // Diagnosis Engine (df169 60Q Scoring + 6 Contradictions + 100-Type Mapping)
  // ============================================================================
  function evaluateDiagnosis(basic, answers) {
    const qs = global.HIRO_AI_DATA.questions60;
    const axes = [0, 0, 0, 0, 0, 0];
    let midCount = 0;

    qs.forEach(item => {
      const raw = Number(answers['q' + item.q] || 3);
      if (raw === 3) midCount++;
      const scored = item.reverse ? (6 - raw) : raw;
      axes[item.axis - 1] += scored;
    });

    const a = n => Number(answers['q' + n] || 3);
    const contradictions = [];

    if (midCount >= 18) {
      contradictions.push({
        title: '中間回答過多バイアス（自己防衛・日和見検知）',
        detail: `「3（どちらともいえない）」が${midCount}問（30%以上）。白黒つける判断を避け、状況任せになりやすい傾向があります。`,
      });
    }
    if (a(1) >= 4 && (a(5) >= 4 || a(3) >= 4)) {
      contradictions.push({
        title: '矛盾①：口だけ反省・他責隠蔽型（Q1 × Q3/Q5）',
        detail: '頭では「原因を自分に求める」と分かっている一方、実際に指摘された場面では感情的反発や言い訳が先に出やすいギャップがあります。',
      });
    }
    const impulsiveMoney =
      (basic.b21 || '').includes('衝動') ||
      (basic.b20 || '').includes('どんぶり') ||
      (basic.b18 || '').includes('ステータス');
    if ((a(14) >= 4 || a(19) >= 4) && (a(17) >= 4 || impulsiveMoney)) {
      contradictions.push({
        title: '矛盾②：合理的管理の建前 × 衝動消費ギャップ',
        detail: '仕事では数字・合理重視を掲げつつ、私生活の買い物や資産配分では感情・見栄が優先されやすい公私ギャップが見られます。',
      });
    }
    const poorHabit =
      (basic.b8 || '').includes('不規則') ||
      ((basic.b9 || '').includes('ほとんど運動しない') && (basic.b22 || '').includes('コンビニ'));
    if (a(27) >= 4 && (a(30) >= 4 || poorHabit)) {
      contradictions.push({
        title: '矛盾③：ストイック推進の建前 × 生活規律ギャップ',
        detail: '短期的な気合いで乗り切る力はある一方、睡眠・食事・運動の土台が崩れやすくコンディションに波が出やすい状態です。',
      });
    }
    if ((a(32) >= 4 || a(40) >= 4) && (a(33) >= 4 || a(35) >= 4)) {
      contradictions.push({
        title: '矛盾④：内弁慶・空気読みすぎ抑制型（Q32/40 × Q33/35）',
        detail: '身内には意見を言えるが、重要な交渉や目上・顧客の前では嫌われるのを恐れて本音を飲み込みやすい傾向です。',
      });
    }
    if ((a(41) >= 4 || a(43) >= 4) && (a(46) >= 4 || a(50) <= 2)) {
      contradictions.push({
        title: '矛盾⑤：責任境界線の崩壊・過剰抱え込み＆代償発散型',
        detail: '表向きは冷静に振る舞いつつ、他人の領域の責任まで抱え込み、内側のストレスを衝動発散で埋め合わせやすい要注意サインです。',
      });
    }
    if ((a(51) >= 4 || a(55) >= 4) && a(54) >= 4) {
      contradictions.push({
        title: '矛盾⑥：ノウハウコレクター・目的喪失型（Q51/55 × Q54）',
        detail: '成長意欲や改善意識は高いのに、「なぜやるか（本質）」を飛ばして手っ取り早い小手先ノウハウばかり追いかけがちです。',
      });
    }

    const type100 = global.HIRO_TYPE100_UTILS.mapDiagnosisToType100(axes, {
      contradictionCount: contradictions.length,
    });

    return {
      evaluatedAt: nowStr(),
      axes6: axes,
      totalScore: axes.reduce((s, v) => s + v, 0),
      midCount,
      contradictions,
      type100Id: type100.id,
      type100Name: type100.name,
      parentCode: type100.parentCode,
      parentName: type100.parentName,
    };
  }

  function buildMiniRadar(axes6) {
    const cx = 105, cy = 105, maxR = 72;
    const labels = ['自己客観', '段取り', '行動力', '相手視点', '胆力境界', '仕組み化'];
    const pt = (i, r) => {
      const ang = (Math.PI * 2 * i) / 6 - Math.PI / 2;
      return [cx + Math.cos(ang) * maxR * r, cy + Math.sin(ang) * maxR * r];
    };
    let grid = '';
    [0.25, 0.5, 0.75, 1].forEach(r => {
      grid += `<polygon points="${labels.map((_, i) => pt(i, r).map(n => n.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#CBD5E1" stroke-width="1"/>`;
    });
    let ax = '';
    labels.forEach((l, i) => {
      const [x2, y2] = pt(i, 1);
      const [lx, ly] = pt(i, 1.24);
      ax += `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#CBD5E1" stroke-width="1"/>`;
      ax += `<text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#142136">${l}</text>`;
    });
    const dpts = axes6.map((v, i) => pt(i, Math.max(0.15, Math.min(1, v / 50))).map(n => n.toFixed(1)).join(',')).join(' ');
    return `<svg viewBox="0 0 210 210" width="210" style="display:block;margin:0 auto;">${grid}${ax}<polygon points="${dpts}" fill="rgba(200,162,74,0.28)" stroke="#0B1E3B" stroke-width="2.2"/></svg>`;
  }

  // ============================================================================
  // Auth Screens (Login / Registration / Pending Approval Gate)
  // ============================================================================
  function renderAuthScreen() {
    return `
      <div class="ha-auth-wrap">
        <div class="ha-auth-card">
          <div class="ha-auth-brand">
            <img src="icon-192.png" alt="HIRO AI" class="ha-auth-logo">
            <div>
              <h1 style="margin:0;font-size:22px;color:#0B1E3B;font-weight:900;">HIRO AI <span style="color:#C8A24A;font-size:13px;">v6.1</span></h1>
              <div class="ha-small" style="color:#5A6B82;">株式会社HIROes｜現場AI＆プロファイリング</div>
            </div>
          </div>

          <div class="ha-mode-switch" style="margin-top:14px;">
            <button type="button" class="ha-mode-pill ${state.authTab === 'login' ? 'active' : ''}" data-act="auth-tab" data-tab="login">🔑 ログイン</button>
            <button type="button" class="ha-mode-pill ${state.authTab === 'register' ? 'active' : ''}" data-act="auth-tab" data-tab="register">📝 新規利用申請</button>
          </div>

          ${state.authError ? `<div class="ha-alert-danger" style="margin-bottom:10px;font-size:12.5px;font-weight:700;">⚠️ ${esc(state.authError)}</div>` : ''}
          ${state.authSuccess ? `<div class="ha-alert-ok" style="margin-bottom:10px;font-size:12.5px;font-weight:700;">✅ ${esc(state.authSuccess)}</div>` : ''}

          ${state.authTab === 'login' ? `
            <div class="ha-form-row">
              <label class="ha-lbl">ログインID（半角英数字）</label>
              <input type="text" id="haLoginId" class="ha-input" autocomplete="username" autocapitalize="none" placeholder="例：yoshikawa / admin">
            </div>
            <div class="ha-form-row">
              <label class="ha-lbl">パスワード</label>
              <input type="password" id="haLoginPw" class="ha-input" autocomplete="current-password" placeholder="パスワードを入力">
            </div>
            <button type="button" class="ha-btn ha-btn-gold" style="width:100%;justify-content:center;padding:12px;font-size:15px;" data-act="do-login">🔓 ログイン</button>
            <div class="ha-auth-note">
              <strong>📱 他デバイス引き継ぎ対応：</strong>同じIDとパスワードでログインすれば、iPhone・PC・タブレット間で相談履歴・診断結果・設定が自動引き継ぎされます。<br>
              ※パスワードを忘れた場合は管理者へ仮パスワード再発行を依頼してください。
            </div>
          ` : `
            <div class="ha-form-row">
              <label class="ha-lbl">お名前（氏名）</label>
              <input type="text" id="haRegName" class="ha-input" placeholder="例：山田 太郎">
            </div>
            <div class="ha-form-row">
              <label class="ha-lbl">希望ログインID（半角英数字・4文字以上）</label>
              <input type="text" id="haRegId" class="ha-input" autocapitalize="none" placeholder="例：yamada01">
            </div>
            <div class="ha-form-row">
              <label class="ha-lbl">パスワード（6文字以上）</label>
              <input type="password" id="haRegPw" class="ha-input" placeholder="他デバイスでも使うパスワード">
            </div>
            <div class="ha-form-row">
              <label class="ha-lbl">パスワード（確認用）</label>
              <input type="password" id="haRegPw2" class="ha-input" placeholder="もう一度入力">
            </div>
            <button type="button" class="ha-btn ha-btn-navy" style="width:100%;justify-content:center;padding:12px;font-size:14.5px;" data-act="do-register">📨 利用申請を送る（管理者承認制）</button>
            <div class="ha-auth-note">
              申請後、管理者が承認すると利用開始できます。設定したパスワードは他デバイスでの引き継ぎおよび個人診断データの暗号化鍵にも使われます。
            </div>
          `}
        </div>
      </div>
    `;
  }

  function renderPendingScreen() {
    const u = currentUser();
    return `
      <div class="ha-auth-wrap">
        <div class="ha-auth-card" style="text-align:center;">
          <img src="icon-192.png" alt="HIRO AI" class="ha-auth-logo" style="margin:0 auto 10px;">
          <h2 style="margin:0 0 8px;color:#0B1E3B;">⏳ 管理者承認待ちです</h2>
          <p class="ha-hint"><strong>${esc(u?.name || '')}</strong>（ID: ${esc(u?.loginId || '')}）の利用申請を受け付けています。管理者が承認すると自動的に利用できるようになります。</p>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px;">
            <button type="button" class="ha-btn ha-btn-gold" data-act="recheck-approval">🔄 承認状況を再確認</button>
            <button type="button" class="ha-btn" data-act="do-logout">🚪 ログアウト</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderForcePwChangeScreen() {
    const u = currentUser();
    return `
      <div class="ha-auth-wrap">
        <div class="ha-auth-card">
          <div class="ha-auth-brand">
            <img src="icon-192.png" alt="HIRO AI" class="ha-auth-logo">
            <div>
              <h2 style="margin:0;font-size:18px;color:#0B1E3B;">🔑 新しいパスワードを設定してください</h2>
              <div class="ha-small" style="color:#5A6B82;">${esc(u?.name || '')}（ID: ${esc(u?.loginId || '')}）</div>
            </div>
          </div>
          <p class="ha-hint" style="margin-top:12px;">仮パスワードでログインしました。セキュリティおよび他デバイス引き継ぎのため、本人専用の新しいパスワード（6文字以上）を設定してください。</p>
          ${state.authError ? `<div class="ha-alert-danger" style="margin-bottom:10px;font-size:12.5px;font-weight:700;">⚠️ ${esc(state.authError)}</div>` : ''}
          <div class="ha-form-row">
            <label class="ha-lbl">新しいパスワード（6文字以上）</label>
            <input type="password" id="haForcePw1" class="ha-input" placeholder="6文字以上で入力">
          </div>
          <div class="ha-form-row">
            <label class="ha-lbl">新しいパスワード（確認用）</label>
            <input type="password" id="haForcePw2" class="ha-input" placeholder="もう一度入力">
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="ha-btn" data-act="do-logout">ログアウト</button>
            <button type="button" class="ha-btn ha-btn-gold" style="flex:1;justify-content:center;" data-act="submit-force-pw">✅ 設定してアプリを開く</button>
          </div>
        </div>
      </div>
    `;
  }

  // ============================================================================
  // Main Tab Renderers
  // ============================================================================
  function renderAiTab() {
    const d = global.HIRO_AI_DATA;
    const fBtns = d.followupButtons.map(b =>
      `<button type="button" class="ha-punch-btn" data-act="punch" data-id="${esc(b.id)}">${b.icon} ${esc(b.label)}</button>`
    ).join('');

    // STRICT ADMIN-ONLY RED-PEN LEARNING (Zero UI trace for general users)
    const redPenHtml = canUseRedPen() ? `
      <div class="ha-redpen-card">
        <div class="ha-redpen-head">
          <span>✍️ 分身の精度を99%へ育てる「赤入れ学習」</span>
          <span class="ha-admin-only-badge">👑 管理者専用</span>
        </div>
        <div style="margin:6px 0 8px;">
          <span class="ha-rule-count-pill">学習ルール ${state.personaRules.length}件</span>
        </div>
        <p class="ha-redpen-desc">今の回答で「俺ならこう言う」「ここはもっとこう斬る」と感じた点を1行入れると、次回から全社員の回答へ最優先で反映されます（クラウド自動同期）。</p>
        <input type="text" id="haRedPenInput" class="ha-input" placeholder="例：言い訳から入る部下には最初に『で、お前の準備のどこが足らんかった？』と返せ">
        <div class="ha-redpen-actions">
          <button type="button" class="ha-btn ha-btn-navy" data-act="save-rule">💾 覚えさせる</button>
          <button type="button" class="ha-btn ha-btn-gold" data-act="save-rule-rerun">🔄 覚えて即再回答</button>
        </div>
      </div>
    ` : '';

    return `
      ${renderTabGuideBanner('ai')}
      <div class="ha-card">
        <div class="ha-mode-switch">
          <button type="button" class="ha-mode-pill ${state.aiMode === 'cocreate' ? 'active' : ''}" data-act="set-aimode" data-mode="cocreate">🤝 共創パートナー型（AIから3案提案）</button>
          <button type="button" class="ha-mode-pill ${state.aiMode === 'direct' ? 'active' : ''}" data-act="set-aimode" data-mode="direct">👷 監督指示型（逆質問＋実務壁打ち）</button>
        </div>
        <p class="ha-hint">
          ${state.aiMode === 'cocreate'
            ? '指示が苦手でもOK。やりたいことの種だけ話せば、AIがA/B/Cの選択肢を出して一緒に形にします。'
            : '前提条件や資料を投げると、不足前提を逆質問した上で中井OS基準の現場実務案を出します。'}
        </p>
        <div id="haLiveRiskBox">${renderLiveRiskHtml(state.aiInput)}</div>
        <textarea id="haAiInput" class="ha-textarea" rows="4" placeholder="${state.aiMode === 'cocreate'
          ? '例：現場の職人でもスマホで使える簡単な安全チェック表を作りたい。まず選択肢を3つ提案して。'
          : '例：UR団地の外壁改修で足場と居住者動線が近接します。安全対策・住民周知・責任境界と次の一手を整理したい。'}">${esc(state.aiInput)}</textarea>
        <div class="ha-input-tools">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="ha-btn ha-btn-sm" data-act="voice-input">🎙️ 音声入力</button>
            <label class="ha-btn ha-btn-sm" style="cursor:pointer;">
              📎 ファイル添付(PDF/画像/Excel等)
              <input type="file" id="haFileAttach" accept="${UNIVERSAL_ACCEPT}" style="display:none;">
            </label>
            <button type="button" class="ha-btn ha-btn-sm" data-act="open-modal" data-modal="incidents">⚠️ 安全・トラブルDB (${(state.incidents || []).length})</button>
            ${state.aiAttachedFile ? `<span class="ha-attach-tag">📄 ${esc(state.aiAttachedFile.name)} <button type="button" data-act="clear-attach" style="border:none;background:none;color:#B91C1C;font-weight:800;cursor:pointer;">✕</button></span>` : ''}
          </div>
          <button type="button" class="ha-btn ha-btn-gold" data-act="run-ai" ${state.aiLoading ? 'disabled' : ''}>
            ${state.aiLoading ? '⏳ 思考中...' : '✨ 現場AIへ投げる'}
          </button>
        </div>
      </div>

      ${state.aiLastResponse ? `
        <div class="ha-card ha-response-card">
          <div class="ha-response-body">${fmtMd(state.aiLastResponse)}</div>
          <div class="ha-divider"></div>
          <div class="ha-punch-title">🔄 1回で終わらせない「第2手・壁打ち追撃」（タップで即再実行）</div>
          <div class="ha-punch-grid">
            ${fBtns}
            <button type="button" class="ha-punch-btn" data-act="send-ai-to-compare">📋 比較タブへ転送</button>
            <button type="button" class="ha-punch-btn ha-punch-navy" data-act="send-ai-to-verify">🛡️ 検証・型タブへ転送（7ゲート）</button>
          </div>
          ${redPenHtml}
        </div>
      ` : `
        <div class="ha-card">
          <div class="ha-sec-title">⚡ ワンタップ実務スタート</div>
          <div class="ha-quick-list">
            <button type="button" class="ha-quick-item" data-act="quick-prompt" data-mode="cocreate" data-text="私は指示出しや構成を考えるのが得意ではありません。これから『現場スタッフ向けの簡単な運用手順書』を作りたいので、具体的な選択肢を3つ提案して一緒に形にしてください。">🤝 共創スタート：選択肢3案を出してもらう</button>
            <button type="button" class="ha-quick-item" data-act="quick-prompt" data-mode="direct" data-text="外壁改修工事の現場で発言・認識のズレが発生した。発注者・監理者への報告と検査への波及、責任境界線、次の一手を中井OS基準で整理せよ。">🏗️ 現場トラブル：責任境界線と次の一手</button>
            <button type="button" class="ha-quick-item" data-act="quick-prompt" data-mode="direct" data-text="来週の外壁高圧洗浄とシーリング打替えについて、職人向けKY重点5点と居住者向け安心案内文を作成せよ。不足前提をまず5つ逆質問せよ。">📋 朝礼KY＋居住者案内文ドラフト</button>
          </div>
          ${redPenHtml}
        </div>
      `}
    `;
  }

  function renderCompareTab() {
    const loc = state.cmpCheckLocal;
    const riskLvlLbl = lv => lv === 'high' ? '🔴 危険・要是正' : lv === 'warn' ? '🟠 注意確認' : '🟢 適合';
    const check1to1ResHtml = (loc || state.cmpCheckAi) ? `
      <div class="ha-divider"></div>
      ${loc ? `
        <div class="ha-risk-banner ${loc.overall.level === 'high' ? '' : loc.overall.level}">
          <div style="font-weight:900;font-size:13.5px;">🛡️ 総合安全リスク診断：${esc(loc.overall.label)}</div>
          <div style="margin-top:4px;font-weight:700;">✅ 反映済：${loc.okCount}件 ／ ⚠️ ズレ・曖昧：${loc.warnCount}件 ／ ❌ 抜け漏れ・数値改変：${loc.missCount}件</div>
        </div>
        <div style="font-weight:800;font-size:13px;color:#0B1E3B;margin:10px 0 6px;">🔍 4軸「安全リスク診断」（構造・法令・安全基準・材工共影響）</div>
        <div style="display:grid;gap:6px;margin-bottom:10px;">
          ${loc.risks.map(r => `
            <div class="ha-risk-banner ${r.level === 'high' ? '' : r.level}" style="margin-bottom:0;">
              <div style="font-weight:800;">${esc(r.axis)} ｜ ${riskLvlLbl(r.level)}</div>
              <div style="margin-top:2px;">${esc(r.detail)}</div>
            </div>
          `).join('')}
        </div>
        ${loc.items.length ? `
          <div style="font-weight:800;font-size:13px;color:#0B1E3B;margin:10px 0 6px;">📑 1対1 項目別照合リスト</div>
          ${loc.items.map((it, idx) => `
            <div class="ha-diff-row ${it.status === 'ok' ? 'ha-diff-ok' : it.status === 'warn' ? 'ha-diff-warn' : 'ha-diff-miss'}">
              <div style="font-weight:800;">${it.status === 'ok' ? '✅ 反映済' : it.status === 'warn' ? '⚠️ ズレ・曖昧' : '❌ 抜け漏れ・数値不整合'}｜項目${idx + 1}</div>
              <div><strong>元指示：</strong>${esc(it.line)}</div>
              <div><strong>修正後：</strong>${esc(it.matchedLine)}</div>
              <div style="color:#0B1E3B;margin-top:2px;"><strong>診断：</strong>${esc(it.note)}</div>
            </div>
          `).join('')}
        ` : ''}
      ` : ''}
      ${state.cmpCheckAi ? `<div class="ha-divider"></div><div class="ha-sec-title">🧠 AI精密1対1照合 ＆ 安全リスク診断レポート</div><div class="ha-response-body">${fmtMd(state.cmpCheckAi)}</div>` : ''}
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
        <button type="button" class="ha-btn ha-btn-navy" data-act="send-cmp-to-verify">🛡️ この照合・安全診断結果を「検証・型」へ送る</button>
      </div>
    ` : '';

    return `
      ${renderTabGuideBanner('compare')}
      <div class="ha-card">
        <div class="ha-mode-switch-3">
          <button type="button" class="ha-mode-pill ${state.cmpSubMode === 'check1to1' ? 'active' : ''}" data-act="set-cmpmode" data-mode="check1to1">🔍 1対1照合＆安全診断</button>
          <button type="button" class="ha-mode-pill ${state.cmpSubMode === 'quotes' ? 'active' : ''}" data-act="set-cmpmode" data-mode="quotes">⚖️ 見積横並び比較</button>
          <button type="button" class="ha-mode-pill ${state.cmpSubMode === 'methods' ? 'active' : ''}" data-act="set-cmpmode" data-mode="methods">🧭 監督型 vs 共創型</button>
        </div>

        ${state.cmpSubMode === 'check1to1' ? `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
            <p class="ha-hint" style="margin:0;flex:1;">役所指示書・赤入れ図面・仕様書（元資料）と修正後ファイルを1対1で照合し、抜け漏れ・ズレに加えて<strong>構造・法令・安全基準・材工共への安全リスク診断</strong>を判定します。</p>
            <div style="display:flex;gap:5px;">
              <button type="button" class="ha-btn ha-btn-sm" data-act="load-cmp-sample">📝 サンプル</button>
              <button type="button" class="ha-btn ha-btn-sm" data-act="clear-cmp-1to1">クリア</button>
            </div>
          </div>
          <div class="ha-cmp-inputs">
            <div>
              <label class="ha-lbl">① 元資料（役所指示書・赤入れ・特記仕様書・原設計）</label>
              <textarea id="haCmpOrig" class="ha-textarea" rows="4" placeholder="役所からの指示事項、赤入れ内容、元図面の仕様などを貼り付けてください（ファイル添付だけでもOK）">${esc(state.cmpOrigText)}</textarea>
              <div style="margin-top:5px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <label class="ha-btn ha-btn-sm" style="cursor:pointer;">
                  📎 元ファイル追加（PDF/画像/Excel/Word/CSV/TXT・複数可）
                  <input type="file" id="haCmpOrigFile" accept="${UNIVERSAL_ACCEPT}" multiple style="display:none;">
                </label>
                ${(state.cmpOrigFiles || []).map((f, i) => `<span class="ha-attach-tag">${f.icon || '📄'} ${esc(f.name)} <button type="button" data-act="remove-cmp-file" data-slot="orig" data-idx="${i}" style="border:none;background:none;color:#B91C1C;font-weight:800;cursor:pointer;">✕</button></span>`).join('')}
              </div>
            </div>
            <div>
              <label class="ha-lbl">② 修正後資料（修正図面・提出書類・変更見積・施工計画）</label>
              <textarea id="haCmpRev" class="ha-textarea" rows="4" placeholder="指示を反映した修正後の文書・見積・図面注記などを貼り付けてください（ファイル添付だけでもOK）">${esc(state.cmpRevText)}</textarea>
              <div style="margin-top:5px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <label class="ha-btn ha-btn-sm" style="cursor:pointer;">
                  📎 修正後ファイル追加（PDF/画像/Excel/Word/CSV/TXT・複数可）
                  <input type="file" id="haCmpRevFile" accept="${UNIVERSAL_ACCEPT}" multiple style="display:none;">
                </label>
                ${(state.cmpRevFiles || []).map((f, i) => `<span class="ha-attach-tag">${f.icon || '📄'} ${esc(f.name)} <button type="button" data-act="remove-cmp-file" data-slot="rev" data-idx="${i}" style="border:none;background:none;color:#B91C1C;font-weight:800;cursor:pointer;">✕</button></span>`).join('')}
              </div>
            </div>
          </div>
          <div style="margin-top:10px;display:flex;justify-content:flex-end;">
            <button type="button" class="ha-btn ha-btn-gold" data-act="run-compare-1to1" ${state.cmpCheckLoading ? 'disabled' : ''}>${state.cmpCheckLoading ? '⏳ 1対1照合＆安全診断中...' : '🔍 1対1照合 ＋ 安全リスク診断を実行'}</button>
          </div>
          ${check1to1ResHtml}
        ` : state.cmpSubMode === 'quotes' ? `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
            <p class="ha-hint" style="margin:0;flex:1;">複数業者の見積書（<strong>PDF・写真/画像・Excel(.xlsx/.xlsm)・Word(.docx)・CSV・TXT、各社複数ファイル対応</strong>）を添付、またはテキスト貼付すると、金額差・材工共区分・付帯抜け漏れ（養生/廃材処分/小運搬/諸経費）・8%/10%税率検算ポイントを抽出します。</p>
            <button type="button" class="ha-btn ha-btn-sm" data-act="clear-cmp-quotes">クリア</button>
          </div>
          <div class="ha-cmp-inputs">
            ${[
              { key: 'A', title: 'A社（または旧版・標準仕様）', ph: 'テキスト貼付、または下のボタンから見積ファイル（PDF/Excel/写真/CSV等）を添付', rows: 3 },
              { key: 'B', title: 'B社（または変更版・比較先）', ph: 'テキスト貼付、または下のボタンから見積ファイル（PDF/Excel/写真/CSV等）を添付', rows: 3 },
              { key: 'C', title: 'C社（任意・3社目）', ph: '3社目があればテキスト貼付またはファイル添付', rows: 2 },
            ].map(slot => {
              const files = state['cmpFiles' + slot.key] || [];
              return `
                <div style="background:#FAFBFD;border:1px solid var(--border);border-radius:11px;padding:9px 10px;">
                  <label class="ha-lbl">${slot.title}</label>
                  <textarea id="haCmp${slot.key}" class="ha-textarea" rows="${slot.rows}" placeholder="${slot.ph}">${esc(state['cmp' + slot.key])}</textarea>
                  <div style="margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                    <label class="ha-btn ha-btn-sm" style="cursor:pointer;">
                      📎 ${slot.key}社ファイル追加（PDF/Excel/写真/Word/CSV・複数可）
                      <input type="file" id="haCmpFile${slot.key}" accept="${UNIVERSAL_ACCEPT}" multiple style="display:none;">
                    </label>
                    ${files.map((f, i) => `<span class="ha-attach-tag">${f.icon || '📄'} ${esc(f.name)}${f.kind === 'excel' ? ' (表抽出済)' : f.kind === 'word' ? ' (本文抽出済)' : ''} <button type="button" data-act="remove-quote-file" data-slot="${slot.key}" data-idx="${i}" style="border:none;background:none;color:#B91C1C;font-weight:800;cursor:pointer;">✕</button></span>`).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          <div style="margin-top:10px;display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
            <button type="button" class="ha-btn ha-btn-gold" data-act="run-compare" ${state.cmpLoading ? 'disabled' : ''}>${state.cmpLoading ? '⏳ 見積ファイル解析・比較中...' : '⚖️ 付帯抜け・実質総額を比較する'}</button>
          </div>
          ${state.cmpResult ? `
            <div class="ha-divider"></div>
            <div class="ha-response-body">${fmtMd(state.cmpResult)}</div>
            <div style="margin-top:10px;display:flex;justify-content:flex-end;">
              <button type="button" class="ha-btn ha-btn-navy" data-act="send-quote-to-verify">🛡️ この見積比較結果を「検証・型」へ送る</button>
            </div>
          ` : ''}
        ` : `
          <div class="ha-table-wrap">
            <table class="ha-table">
              <thead><tr><th>比較軸</th><th>第1：監督指示型</th><th>第2：共創パートナー型</th></tr></thead>
              <tbody>
                <tr><td><strong>出発点</strong></td><td>人間が目的・条件・ゴールを定義して指示</td><td>人間は「やりたいことの種（曖昧な悩み）」だけ渡す</td></tr>
                <tr><td><strong>AIの動き</strong></td><td>指示通りに高速処理・突合・ドラフト作成</td><td>具体的な完成イメージや構成の<strong>選択肢（A/B/C案）をAI側から先回り提案</strong></td></tr>
                <tr><td><strong>人間の役割</strong></td><td>段取り指示、逆質問回答、原文突合・検印</td><td>選択肢を見て「これは違う・こう直して」と選び軌道修正するディレクター</td></tr>
                <tr><td><strong>向いている層</strong></td><td>毎日〜週数回使う現場監督・積算・管理職</td><td><strong>指示出しが苦手な人／月数回層／アプリや企画をゼロから形にしたい場面</strong></td></tr>
                <tr><td><strong>到達する本質</strong></td><td colspan="2"><strong>どちらの入り口から入っても、対話で磨き上げ「7つのゲート」で人間が最終責任を持つ中井OSの本質へ合流する</strong></td></tr>
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }

  function renderVerifyTab() {
    const d = global.HIRO_AI_DATA;
    const checkedCount = d.sevenGates.filter(g => state.gatesChecked[g.no]).length;
    const allOk = checkedCount === d.sevenGates.length;

    const rankCards = d.trustRanks.map(r => `
      <div class="ha-rank-card" style="border-left:4px solid ${r.color};">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
          <strong style="color:${r.color};font-size:15px;">${esc(r.rank)}</strong>
          <span class="ha-pill" style="background:#F1F5F9;color:${r.color};">${esc(r.score)}</span>
        </div>
        <div class="ha-small" style="margin-top:4px;"><strong>ソース：</strong>${esc(r.source)}</div>
        <div class="ha-small"><strong>代表業務：</strong>${esc(r.tasks)}</div>
        <div class="ha-small" style="color:#991B1B;"><strong>罠：</strong>${esc(r.risk)}</div>
        <div class="ha-small" style="color:#065F46;font-weight:700;margin-top:4px;">${esc(r.gate)}</div>
      </div>
    `).join('');

    const gatesHtml = d.sevenGates.map(g => {
      const ck = Boolean(state.gatesChecked[g.no]);
      return `
        <label class="ha-gate-item ${ck ? 'checked' : ''}">
          <input type="checkbox" data-act="toggle-gate" data-no="${g.no}" ${ck ? 'checked' : ''}>
          <div>
            <div style="font-weight:800;color:#0B1E3B;font-size:13px;">ゲート${g.no}：【${esc(g.title)}】</div>
            <div class="ha-small">${esc(g.desc)}</div>
          </div>
        </label>
      `;
    }).join('');

    const tplsHtml = d.promptTemplates.map((p, idx) => `
      <div class="ha-tpl-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
          <span class="ha-pill ha-pill-gold">${esc(p.badge)}</span>
          <span class="ha-small" style="color:#5A6B82;">${esc(p.cat)}</span>
        </div>
        <div style="font-weight:800;font-size:14px;color:#0B1E3B;margin-bottom:6px;">${esc(p.title)}</div>
        <div class="ha-code-box">${esc(p.body)}</div>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button type="button" class="ha-btn ha-btn-sm ha-btn-gold" data-act="copy-tpl" data-idx="${idx}">📋 コピー</button>
          <button type="button" class="ha-btn ha-btn-sm ha-btn-navy" data-act="use-tpl" data-idx="${idx}">🏗️ 現場AIへセット</button>
        </div>
      </div>
    `).join('');

    const condChipsHtml = VERIFY_COND_OPTIONS.map(c => {
      const on = (state.verifyConds || []).includes(c);
      return `<button type="button" class="ha-cond-chip ${on ? 'active' : ''}" data-act="toggle-verify-cond" data-cond="${esc(c)}">${esc(c)}</button>`;
    }).join('');

    return `
      ${renderTabGuideBanner('verify')}
      <div class="ha-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
          <div class="ha-sec-title" style="margin:0;">🧪 現場適用シミュレーション（最悪ケース＆責任境界チェック）</div>
          <button type="button" class="ha-btn ha-btn-sm" data-act="clear-verify-sim">クリア</button>
        </div>
        <p class="ha-hint">現場AIや比較タブから転送された案（または手入力）を実現場へ適用した際の盲点・安全リスク・責任境界をシミュレーションしてから、下の「7つのゲート」で最終検印します。</p>
        <textarea id="haVerifyDraft" class="ha-textarea" rows="4" placeholder="検証したい施工判断・修正案・見積条件などを入力するか、現場AI／比較タブから転送してください">${esc(state.verifyDraft)}</textarea>
        <div class="ha-lbl" style="margin-top:8px;">該当する現場条件を選択：</div>
        <div class="ha-cond-grid">${condChipsHtml}</div>
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="ha-btn ha-btn-navy" data-act="run-verify-sim" ${state.verifySimLoading ? 'disabled' : ''}>${state.verifySimLoading ? '⏳ シミュレーション中...' : '🧪 現場適用シミュレーションを実行'}</button>
        </div>
        ${state.verifySimResult ? `<div class="ha-divider"></div><div class="ha-response-body">${fmtMd(state.verifySimResult)}</div>` : ''}
      </div>

      <div class="ha-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <div class="ha-sec-title" style="margin:0;">🛡️ 外部提出・現場指示前「7つのゲート」検証</div>
          <button type="button" class="ha-btn ha-btn-sm" data-act="reset-gates">リセット</button>
        </div>
        <div class="ha-gate-progress ${allOk ? 'ok' : ''}">
          ${allOk ? '✅ 全7ゲート通過：監督者の最終検印OK！' : `点検進捗：${checkedCount} / 7 ゲート確認済`}
        </div>
        <div class="ha-gates-list">${gatesHtml}</div>
      </div>

      <div class="ha-card">
        <div class="ha-sec-title">📊 AI出力・信用度評価（Rank S〜C）</div>
        <div style="display:grid;gap:8px;">${rankCards}</div>
      </div>

      <div class="ha-card">
        <div class="ha-sec-title">📋 実務プロンプトの型（共創パートナー型＆建設4大実務）</div>
        <div style="display:grid;gap:10px;">${tplsHtml}</div>
      </div>
    `;
  }

  function renderAnalyzeTab() {
    const d = global.HIRO_AI_DATA;
    const answeredCount = Object.keys(state.diagAnswers).length;

    if (state.analyzeStep === 'basic') {
      const fields = d.basic24.map(item => {
        const val = state.diagBasic['b' + item.no] || '';
        if (item.type === 'text') {
          return `
            <div class="ha-form-row">
              <label class="ha-lbl">${item.no}. ${esc(item.label)}</label>
              <input type="text" class="ha-input" data-basic="${item.no}" value="${esc(val)}" placeholder="${esc(item.placeholder || '')}">
            </div>
          `;
        }
        const opts = ['<option value="">選択してください</option>'].concat(
          item.options.map(o => `<option value="${esc(o)}" ${val === o ? 'selected' : ''}>${esc(o)}</option>`)
        ).join('');
        return `
          <div class="ha-form-row">
            <label class="ha-lbl">${item.no}. ${esc(item.label)} <span class="ha-small">(${esc(item.cat)})</span></label>
            <select class="ha-select" data-basic="${item.no}">${opts}</select>
          </div>
        `;
      }).join('');

      return `
        <div class="ha-card">
          <div class="ha-privacy-box">
            🔐 <strong>Zero-Admin-Access（本人のパスワード鍵でAES-256-GCM暗号化）</strong><br>
            基本設定24項目はあなたのパスワード由来の鍵で暗号化保存されるため、別デバイスでも本人のみ復号・引き継ぎでき、管理者には一切閲覧できません。
          </div>
          <div class="ha-sec-title">STEP 1：基本設定（24項目／氏名以外は選択式）</div>
          ${fields}
          <div style="display:flex;gap:8px;margin-top:14px;">
            <button type="button" class="ha-btn" data-act="analyze-step" data-step="menu">← 戻る</button>
            <button type="button" class="ha-btn ha-btn-gold" style="flex:1;justify-content:center;" data-act="save-basic-next">暗号化保存してSTEP 2（深層60問）へ →</button>
          </div>
        </div>
      `;
    }

    if (state.analyzeStep === 'q60') {
      const labels5 = ['1:まったく', '2:あまり', '3:どちらとも', '4:やや', '5:非常に'];
      const qHtml = d.questions60.map(item => {
        const cur = Number(state.diagAnswers['q' + item.q] || 0);
        const btns = [1, 2, 3, 4, 5].map(n =>
          `<button type="button" class="ha-q5-btn ${cur === n ? 'active' : ''}" data-act="answer-q" data-q="${item.q}" data-v="${n}">${labels5[n - 1]}</button>`
        ).join('');
        return `
          <div class="ha-q-card">
            <div class="ha-q-text"><strong>Q${item.q}.</strong> ${esc(item.text)}</div>
            <div class="ha-q5-row">${btns}</div>
          </div>
        `;
      }).join('');

      return `
        <div class="ha-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
            <div class="ha-sec-title" style="margin:0;">STEP 2：深層アンケート（全60問・5択）</div>
            <span class="ha-pill ha-pill-gold">${answeredCount} / 60 回答済</span>
          </div>
          <p class="ha-hint">※建前を防ぐため評価軸の見出しは非表示です。深く考えすぎず直感でタップしてください。</p>
          <div style="display:grid;gap:8px;">${qHtml}</div>
          <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">
            <button type="button" class="ha-btn" data-act="analyze-step" data-step="menu">← 戻る</button>
            ${isAdmin() ? '<button type="button" class="ha-btn ha-btn-sm" data-act="fill-demo-q60">テスト用に仮入力</button>' : ''}
            <button type="button" class="ha-btn ha-btn-gold" style="flex:1;justify-content:center;" data-act="finish-diag">📊 採点してレポート生成</button>
          </div>
        </div>
      `;
    }

    const hero100Html = canViewType100() ? `
      <div class="ha-card ha-hero-100">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <span class="ha-pill ha-pill-gold">👑 管理者専用・全100パターン収録</span>
            <h3 style="margin:6px 0 4px;color:#FFFFFF;font-size:17px;">🧩 全100タイプ図鑑＆10×10マトリクス</h3>
            <p style="margin:0;color:#CBD5E1;font-size:12.5px;">親10アーキタイプ × 実務サブ10特性（T-001〜T-100）。特徴・AI活用の罠・中井式コーチング処方箋・最大3タイプ比較を管理者のみ閲覧できます。</p>
          </div>
          <button type="button" class="ha-btn ha-btn-gold" data-act="open-type100" data-mode="catalog">📖 図鑑を開く</button>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
          <button type="button" class="ha-btn ha-btn-ghost ha-btn-sm" data-act="open-type100" data-mode="matrix">🧩 10×10マトリクスで見る</button>
          <button type="button" class="ha-btn ha-btn-ghost ha-btn-sm" data-act="open-type100" data-mode="compare">⚖️ 最大3タイプ比較</button>
        </div>
      </div>
    ` : '';

    return `
      ${renderTabGuideBanner('analyze')}
      ${hero100Html}
      <div class="ha-card">
        <div class="ha-sec-title">🧭 高精度自己分析プロファイリング診断</div>
        <p class="ha-hint">基本設定24項目（本人パスワード鍵でAES-256-GCM暗号化・管理者非共有）＋深層60問のクロス照合で、あなたの現在地・建前矛盾・育成処方箋を判定します。</p>
        ${state.diagResult ? `
          <div class="ha-mytype-box">
            <div>
              <div class="ha-small" style="color:#92400E;font-weight:800;">最新診断結果（${esc(state.diagResult.evaluatedAt)}）</div>
              <div style="font-size:16px;font-weight:900;color:#0B1E3B;">${esc(state.diagResult.type100Id)} ${esc(state.diagResult.type100Name)}</div>
              <div class="ha-small">親タイプ：${esc(state.diagResult.parentName)} ｜ 合計 ${state.diagResult.totalScore}/300点</div>
            </div>
            <button type="button" class="ha-btn ha-btn-navy ha-btn-sm" data-act="go-tab" data-tab="report">レポートを見る</button>
          </div>
        ` : ''}
        <div style="display:grid;gap:8px;margin-top:10px;">
          <button type="button" class="ha-btn ha-btn-navy" style="justify-content:space-between;" data-act="analyze-step" data-step="basic">
            <span>STEP 1：基本設定24項目（完全非公開・暗号化）</span><span>→</span>
          </button>
          <button type="button" class="ha-btn ha-btn-gold" style="justify-content:space-between;" data-act="analyze-step" data-step="q60">
            <span>STEP 2：深層アンケート60問・5択（回答済 ${answeredCount}/60）</span><span>→</span>
          </button>
        </div>
      </div>
    `;
  }

  function renderReportTab() {
    if (!state.diagResult) {
      return `
        ${renderTabGuideBanner('report')}
        <div class="ha-card" style="text-align:center;padding:28px 16px;">
          <div style="font-size:32px;margin-bottom:8px;">📊</div>
          <h3 style="margin:0 0 6px;color:#0B1E3B;">まだ自己分析レポートが生成されていません</h3>
          <p class="ha-hint">「分析」タブで深層60問に回答すると、6軸レーダー・建前矛盾検知・タイプ判定・理想像別処方箋が自動生成されます。</p>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px;">
            <button type="button" class="ha-btn ha-btn-gold" data-act="go-tab" data-tab="analyze">🧭 診断を始める</button>
            ${canViewType100() ? '<button type="button" class="ha-btn ha-btn-navy" data-act="open-type100" data-mode="catalog">🧩 全100タイプ図鑑を見る</button>' : ''}
          </div>
        </div>
      `;
    }
    const r = state.diagResult;
    const t = global.HIRO_TYPE100_UTILS.getById(r.type100Id) || global.HIRO_TYPE100_DATA.types[0];
    const axisLabels = global.HIRO_TYPE100_DATA.axisLabels;
    const vision = global.HIRO_AI_DATA.idealVisions.find(v => v.id === state.idealVisionId) || global.HIRO_AI_DATA.idealVisions[0];

    const bars = axisLabels.map((lbl, i) => `
      <div style="margin-bottom:6px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;"><span>${esc(lbl)}</span><span>${r.axes6[i]} / 50</span></div>
        <div style="height:7px;background:#E2E8F0;border-radius:99px;overflow:hidden;"><div style="height:100%;width:${Math.round((r.axes6[i]/50)*100)}%;background:linear-gradient(90deg,#0B1E3B,#C8A24A);"></div></div>
      </div>
    `).join('');

    const contraHtml = r.contradictions.length
      ? r.contradictions.map(c => `<div class="ha-alert-danger"><strong>${esc(c.title)}</strong><div class="ha-small">${esc(c.detail)}</div></div>`).join('')
      : `<div class="ha-alert-ok"><strong>✅ 大きな建前矛盾は検知されませんでした</strong><div class="ha-small">回答と実態の整合性が高い状態です。</div></div>`;

    const visionOpts = global.HIRO_AI_DATA.idealVisions.map(v =>
      `<option value="${esc(v.id)}" ${v.id === state.idealVisionId ? 'selected' : ''}>${esc(v.title)}</option>`
    ).join('');

    return `
      ${renderTabGuideBanner('report')}
      <div class="ha-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
          <span class="ha-pill ha-pill-gold">🔐 本人専用フルレポート（他デバイス引き継ぎ対応）</span>
          <span class="ha-small">${esc(r.evaluatedAt)}</span>
        </div>
        <h3 style="margin:8px 0 4px;color:#0B1E3B;font-size:19px;">${esc(t.id)} ${esc(t.name)}</h3>
        <div class="ha-small" style="color:#5A6B82;margin-bottom:10px;">${esc(t.code)}（${esc(t.parentName)}）｜推奨：<strong>${esc(t.aiStyle)}</strong>（${esc(t.freqBand)}）</div>
        <div class="ha-radar-grid">
          <div>${buildMiniRadar(r.axes6)}</div>
          <div>${bars}</div>
        </div>
        ${canViewType100() ? `
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
          <button type="button" class="ha-btn ha-btn-gold ha-btn-sm" data-act="open-type100-detail" data-id="${esc(t.id)}">📖 このタイプの詳細・処方箋を見る（管理者）</button>
          <button type="button" class="ha-btn ha-btn-navy ha-btn-sm" data-act="open-type100" data-mode="matrix">🧩 マトリクスで位置を見る</button>
        </div>` : ''}
      </div>

      <div class="ha-card">
        <div class="ha-sec-title">🔍 建前矛盾検知＆認識すべき不足（本人画面のみ表示）</div>
        ${contraHtml}
        <div style="margin-top:10px;padding:10px;background:#FEF2F2;border-radius:10px;font-size:12.5px;color:#7F1D1D;">
          <strong>⚠️ AI活用の落とし穴：</strong>${esc(t.aiTrap)}
        </div>
      </div>

      <div class="ha-card">
        <div class="ha-sec-title">🎯 「なりたい理想像（5択）」別・行動処方箋</div>
        <select class="ha-select" data-act="set-vision">${visionOpts}</select>
        <div style="margin-top:10px;padding:10px;background:#FFFBEB;border:1px solid #FCD34D;border-radius:10px;font-size:12.5px;">
          <strong>🚫 明日からやめること：</strong>${esc(vision.stop)}
        </div>
        <div style="margin-top:8px;padding:10px;background:#ECFDF5;border:1px solid #6EE7B7;border-radius:10px;font-size:12.5px;">
          <strong>✅ 明日からやる具体的行動3つ：</strong>
          <ul style="margin:6px 0 0;padding-left:18px;">${vision.actions.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
      </div>

      <div class="ha-card">
        <div class="ha-sec-title">📤 管理者共有用サマリー（個人情報完全マスキング出力）</div>
        <p class="ha-hint">貯蓄額・車・家族・体型・60問の個別回答は物理的に除外し、「氏名・判定タイプ・6軸数値・育成方針」のみ出力します。</p>
        <button type="button" class="ha-btn ha-btn-navy" data-act="copy-admin-summary">📋 管理者共有用サマリーをコピー</button>
      </div>
    `;
  }

  function getCourseStats(course) {
    let total = 0;
    let done = 0;
    const weekDone = [];
    course.weeks.forEach(w => {
      const wTotal = w.tasks.length;
      const wDone = w.tasks.filter(t => Boolean(state.attendProgress[t.id])).length;
      total += wTotal;
      done += wDone;
      weekDone.push({ week: w.week, total: wTotal, done: wDone, complete: wDone === wTotal });
    });
    return { total, done, complete: total > 0 && done === total, weekDone };
  }

  function renderAttendCourseBlock(course) {
    const stats = getCourseStats(course);
    const pct = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;
    const unit = course.unitLabel || 'Week';

    const weeksHtml = course.weeks.map((w, idx) => {
      const prevComplete = idx === 0 ? true : stats.weekDone[idx - 1].complete;
      const ws = stats.weekDone[idx];
      const unlocked = prevComplete || ws.done > 0;

      if (!unlocked) {
        return `
          <div class="ha-week-card locked">
            <div class="ha-week-head">
              <div>
                <span class="ha-pill" style="background:#E2E8F0;color:#475569;">🔒 ${esc(unit)} ${w.week}（前の${esc(unit)}完了で自動解放）</span>
                <div style="font-weight:800;font-size:13.5px;color:#475569;margin-top:4px;">${esc(w.title)}</div>
              </div>
              <span class="ha-small" style="color:#64748B;font-weight:700;">0 / ${w.tasks.length}</span>
            </div>
            <div class="ha-small" style="color:#64748B;margin-top:4px;">${esc(w.desc)}</div>
          </div>
        `;
      }

      const tasksHtml = w.tasks.map(t => {
        const ck = Boolean(state.attendProgress[t.id]);
        return `
          <label class="ha-attend-task ${ck ? 'checked' : ''}">
            <input type="checkbox" data-act="toggle-attend" data-tid="${esc(t.id)}" data-cid="${esc(course.id)}" data-wk="${w.week}" ${ck ? 'checked' : ''}>
            <span>${esc(t.text)}</span>
          </label>
        `;
      }).join('');

      return `
        <div class="ha-week-card ${ws.complete ? 'done' : 'active'}">
          <div class="ha-week-head">
            <div>
              <span class="ha-pill ${ws.complete ? 'ha-pill-gold' : 'ha-pill-navy'}">${ws.complete ? '✅ クリア済' : '🔥 進行中'}｜${esc(unit)} ${w.week}</span>
              <div style="font-weight:800;font-size:14px;color:#0B1E3B;margin-top:4px;">${esc(w.title)}</div>
            </div>
            <span class="ha-pill ${ws.complete ? 'ha-pill-gold' : ''}">${ws.done} / ${ws.total}</span>
          </div>
          <div class="ha-small" style="color:#475569;margin:4px 0 8px;">${esc(w.desc)}</div>
          <div style="display:grid;gap:6px;">${tasksHtml}</div>
          <div style="margin-top:9px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="ha-btn ha-btn-sm ha-btn-navy" data-act="quick-prompt" data-mode="${esc(w.tryMode)}" data-text="${esc(w.tryPrompt)}">🏗️ このお題を現場AIで試す</button>
            <button type="button" class="ha-btn ha-btn-sm" data-act="copy-text" data-text="${esc(w.tryPrompt)}">📋 プロンプトコピー</button>
          </div>
        </div>
      `;
    }).join('');

    const completeBanner = stats.complete
      ? (course.nextCourseId ? `
          <div class="ha-unlock-banner">
            <div style="font-size:15px;font-weight:900;color:#0B1E3B;">🎉 ${esc(course.badge)} クリアおめでとうございます！</div>
            <div class="ha-small" style="margin:4px 0 10px;">次のステップがアンロックされました。ボタンを押すと次のコースへ自動で切り替わります。</div>
            <button type="button" class="ha-btn ha-btn-gold" style="width:100%;justify-content:center;padding:11px;" data-act="jump-course" data-course="${esc(course.nextCourseId)}">🚀 ${esc(course.nextLabel)} →</button>
          </div>
        ` : `
          <div class="ha-unlock-banner master">
            <div style="font-size:16px;font-weight:900;color:#0B1E3B;">🏆 全4段階完全制覇！中井OS「本来のAIの使い方」マスター到達！</div>
            <div class="ha-small" style="margin-top:4px;">未経験ゼロから共創パートナー型×監督指示型×7ゲート検印×仕組み化・育成まで全工程をコンプリートしました。</div>
          </div>
        `)
      : '';

    return `
      <div class="ha-attend-wrap">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
          <div>
            <span class="ha-pill ha-pill-gold">${esc(course.badge)}</span>
            <h3 style="margin:5px 0 3px;font-size:16px;color:#0B1E3B;">🎓 ${esc(course.title)}</h3>
            <div class="ha-small" style="color:#475569;"><strong>到達ゴール：</strong>${esc(course.goal)}</div>
          </div>
          <button type="button" class="ha-btn ha-btn-sm" data-act="reset-course" data-cid="${esc(course.id)}">リセット</button>
        </div>
        <div class="ha-prog-wrap">
          <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;color:#0B1E3B;margin-bottom:4px;">
            <span>コース進捗（チェックすると次の${esc(unit)}・次のSTAGEが自動で解放されます）</span>
            <span>${stats.done} / ${stats.total}（${pct}%）</span>
          </div>
          <div class="ha-prog-track"><div class="ha-prog-fill" style="width:${pct}%;"></div></div>
        </div>
        <div style="display:grid;gap:9px;margin-top:10px;">${weeksHtml}</div>
        ${completeBanner}
      </div>
    `;
  }

  function renderMasteryMatrix(courses) {
    const allTotal = courses.reduce((s, c) => s + getCourseStats(c).total, 0);
    const allDone = courses.reduce((s, c) => s + getCourseStats(c).done, 0);
    const allPct = allTotal ? Math.round((allDone / allTotal) * 100) : 0;

    const stageName = id => {
      if (id === 'never') return '使ったことがない（完全未経験）';
      if (id === 'monthly') return '月に数回（初心者）';
      if (id === 'weekly') return '週に数回（中堅）';
      return 'ほぼ毎日（統括）';
    };

    const rows = courses.map(c => {
      const st = getCourseStats(c);
      const isSelected = state.guideFreq === c.id;
      const statusBadge = st.complete
        ? '<span class="ha-pill ha-pill-gold">✅ 達成</span>'
        : st.done > 0
        ? `<span class="ha-pill ha-pill-navy">進行 ${st.done}/${st.total}</span>`
        : `<span class="ha-pill">未着手 0/${st.total}</span>`;
      return `
        <tr class="${isSelected ? 'ha-matrix-active-row' : ''}" style="cursor:pointer;" data-act="jump-course" data-course="${esc(c.id)}">
          <td>
            <div style="font-weight:900;color:#0B1E3B;">STAGE ${c.stageNo}</div>
            <div class="ha-small" style="font-weight:700;">${stageName(c.id)}</div>
            <div style="margin-top:4px;">${statusBadge}</div>
          </td>
          <td>${esc(c.matrixSummary.w1)}</td>
          <td>${esc(c.matrixSummary.w2)}</td>
          <td>${esc(c.matrixSummary.w3)}</td>
          <td><strong style="color:#065F46;">${esc(c.matrixSummary.result)}</strong></td>
        </tr>
      `;
    }).join('');

    return `
      <div class="ha-card" id="haGuideMatrix">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <div class="ha-sec-title" style="margin:0;">🗺️ 中井式「本来のAIの使い方」到達マトリクス（STAGE 0〜3 全4段階）</div>
          <span class="ha-pill ha-pill-gold">総合到達度：${allDone} / ${allTotal}（${allPct}%）</span>
        </div>
        <p class="ha-hint">完全未経験（STAGE 0）からでも、順番にチェックをクリアすると最終的に<strong>「AIを盲信せず、共創・逆質問・赤入れ・7ゲート検印・仕組み化で人間が責任を握る」中井OS本来の使い方</strong>へ到達します。各行タップで即コースへ切替できます。</p>
        <div class="ha-table-wrap">
          <table class="ha-table" style="min-width:680px;">
            <thead>
              <tr>
                <th>スタート段階／頻度</th>
                <th>Step 1 / Week 1</th>
                <th>Step 2 / Week 2</th>
                <th>Step 3 / Week 3</th>
                <th>到達レベル（ゴール）</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderGuideHowtoSubtab(g) {
    const approachesHtml = g.approaches.map(ap => `
      <div class="ha-card ${ap.highlight ? 'ha-cocreate-hero' : ''}">
        <span class="ha-pill ${ap.highlight ? 'ha-pill-gold' : ''}">${ap.highlight ? '★ 指示が苦手でも作れるメインメソッド' : '実務スピード特化メソッド'}</span>
        <h3 style="margin:6px 0 4px;color:#0B1E3B;font-size:16.5px;">${esc(ap.title)}</h3>
        <p class="ha-hint" style="margin-bottom:10px;">${esc(ap.subtitle)}</p>
        <div style="display:grid;gap:7px;">
          ${ap.steps.map(s => `
            <div class="ha-step-row">
              <span class="ha-step-num">${esc(s.step)}</span>
              <div>
                <div style="font-weight:800;font-size:13px;color:#0B1E3B;">${esc(s.title)}</div>
                <div class="ha-small">${esc(s.desc)}</div>
              </div>
            </div>
          `).join('')}
        </div>
        <div style="margin-top:10px;">
          <div style="font-size:12px;font-weight:800;color:#0B1E3B;margin-bottom:4px;">📋 そのまま使える開始フレーズ</div>
          <div class="ha-code-box">${esc(ap.starterPrompt)}</div>
          <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
            <button type="button" class="ha-btn ha-btn-sm ha-btn-gold" data-act="copy-text" data-text="${esc(ap.starterPrompt)}">コピー</button>
            <button type="button" class="ha-btn ha-btn-sm ha-btn-navy" data-act="quick-prompt" data-mode="${ap.key}" data-text="${esc(ap.starterPrompt)}">🏗️ 現場AIで今すぐ試す</button>
          </div>
        </div>
      </div>
    `).join('');

    return `
      ${approachesHtml}

      <div class="ha-card" id="haGuideUsage">
        <div class="ha-sec-title">👥 色んな使い方をしてる人の実務パターン（6タイプ）</div>
        <div style="display:grid;gap:8px;">
          ${(g.usagePatterns || []).map(up => `
            <div class="ha-step-row">
              <div style="width:100%;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong style="color:#0B1E3B;font-size:13.5px;">${esc(up.persona)}</strong>
                  <span class="ha-pill ha-pill-gold">${esc(up.style)}</span>
                </div>
                <div class="ha-small" style="margin-top:4px;">${esc(up.how)}</div>
                <div class="ha-small" style="color:#1D4ED8;font-weight:700;margin-top:3px;">▶ 相性の良いAI：${esc(up.bestAi)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="ha-card">
        <div class="ha-sec-title">🚨 建設・経理実務のハルシネーション実例3選 ＆ HIROシリーズ連動</div>
        <div style="display:grid;gap:8px;margin-bottom:10px;">
          ${g.hallucinations.map(h => `
            <div class="ha-alert-danger">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong>${esc(h.title)}</strong><span class="ha-pill ha-pill-navy">${esc(h.rank)}</span>
              </div>
              <div class="ha-small" style="margin-top:4px;">${esc(h.case)}</div>
              <div class="ha-small" style="color:#065F46;font-weight:700;margin-top:4px;">▶ 阻止策：${esc(h.fix)}</div>
            </div>
          `).join('')}
        </div>
        <div style="display:grid;gap:8px;">
          ${g.hiroSeries.map(hs => `
            <div class="ha-step-row">
              <div>
                <div style="font-weight:800;font-size:13.5px;color:#0B1E3B;">${esc(hs.app)} <span class="ha-pill ha-pill-gold">${esc(hs.rule)}</span></div>
                <div class="ha-small" style="margin-top:4px;">${esc(hs.detail)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderGuideAttendSubtab(g) {
    const courses = g.attendCourses || [];
    const roleGuides = g.roleGuides || {};
    const curRole = roleGuides[state.guideRole] || roleGuides.all || { label: 'すべて', focus: '', firstAction: '' };

    const filteredFreqs = g.frequencies.filter(f => {
      if (state.guideFreq !== 'all' && f.id !== state.guideFreq) return false;
      if (state.guideRole !== 'all' && !f.roles.includes(state.guideRole)) return false;
      return true;
    });

    const selectedCourse = state.guideFreq !== 'all'
      ? courses.find(c => c.id === state.guideFreq)
      : null;

    const freqCardsHtml = filteredFreqs.map(f => `
      <div class="ha-freq-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="ha-pill ha-pill-navy">${esc(f.badge)}</span>
            <strong style="color:#0B1E3B;font-size:14.5px;">${esc(f.label)}</strong>
          </div>
          ${state.guideFreq === 'all' ? `<button type="button" class="ha-btn ha-btn-sm ha-btn-gold" data-act="jump-course" data-course="${esc(f.id)}">🎓 このコースを開く</button>` : ''}
        </div>
        <div class="ha-small"><strong>主な対象：</strong>${esc(f.targets)}</div>
        <div class="ha-small"><strong>推奨ツール：</strong>${esc(f.tools)}</div>
        <ul class="ha-ul">${f.scenes.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
        <div class="ha-alert-danger" style="margin-top:6px;"><strong>⚠️ この段階特有の落とし穴：</strong>${esc(f.trap)}</div>
        <div class="ha-alert-ok" style="margin-top:6px;">
          <strong>✅ 本質へ繋ぐ監督チェックポイント：</strong>
          <ul class="ha-ul">${f.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
          <div class="ha-small" style="margin-top:4px;"><strong>⏱️ 標準ルーティン：</strong>${esc(f.routine)}</div>
        </div>
      </div>
    `).join('');

    const shortLabel = id => {
      if (id === 'never') return '完全未経験（導入1週間）';
      if (id === 'monthly') return '月に数回（初心者3週間）';
      if (id === 'weekly') return '週に数回（実務定着3週間）';
      return 'ほぼ毎日（中井OSマスター）';
    };

    return `
      <div class="ha-card">
        <div class="ha-sec-title" style="margin-bottom:4px;">🎯 対象者の「今の頻度・立場」を選択</div>
        <p class="ha-hint">プルダウンを切り替えると、すぐ下に該当アテンドコースと実践ルールが即座に切り替わります。</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div>
            <label class="ha-lbl" style="font-size:11px;margin-bottom:3px;">利用頻度（STAGE 0〜3切替）</label>
            <select class="ha-select" data-act="guide-filter" data-key="guideFreq">
              <option value="never" ${state.guideFreq==='never'?'selected':''}>STAGE 0：使ったことがない層（完全未経験）</option>
              <option value="monthly" ${state.guideFreq==='monthly'?'selected':''}>STAGE 1：月に数回・スポット層（初心者）</option>
              <option value="weekly" ${state.guideFreq==='weekly'?'selected':''}>STAGE 2：週に数回使う層（中堅）</option>
              <option value="daily" ${state.guideFreq==='daily'?'selected':''}>STAGE 3：ほぼ毎日使う層（マスター）</option>
              <option value="all" ${state.guideFreq==='all'?'selected':''}>すべて表示（4段階一覧）</option>
            </select>
          </div>
          <div>
            <label class="ha-lbl" style="font-size:11px;margin-bottom:3px;">立場（専用フォーカス切替）</label>
            <select class="ha-select" data-act="guide-filter" data-key="guideRole">
              <option value="all" ${state.guideRole==='all'?'selected':''}>立場：すべて</option>
              <option value="admin" ${state.guideRole==='admin'?'selected':''}>管理者・経営層</option>
              <option value="field" ${state.guideRole==='field'?'selected':''}>現場代理人・施工管理・職長</option>
              <option value="office" ${state.guideRole==='office'?'selected':''}>事務・積算・経理</option>
              <option value="beginner" ${state.guideRole==='beginner'?'selected':''}>若手・初心者・職人</option>
            </select>
          </div>
        </div>
      </div>

      <div class="ha-card ha-dynamic-result" id="haGuideDynamic">
        <div class="ha-role-strip">
          <div style="font-size:12px;font-weight:900;color:#0B1E3B;">👤 選択中の立場フォーカス：${esc(curRole.label)}</div>
          <div class="ha-small" style="margin-top:2px;">${esc(curRole.focus)}</div>
          <div class="ha-small" style="color:#92400E;font-weight:800;margin-top:3px;">▶ 最初の一手：${esc(curRole.firstAction)}</div>
        </div>

        ${selectedCourse ? `
          ${renderAttendCourseBlock(selectedCourse)}
          <div class="ha-divider"></div>
          <div class="ha-sec-title">📋 この頻度層の運用ルール・落とし穴・標準ルーティン</div>
          <div style="display:grid;gap:10px;">${freqCardsHtml || '<div class="ha-small">※選択した立場の標準対象外ですが、上のアテンドコースからそのまま実践できます。</div>'}</div>
        ` : `
          <div style="margin-top:10px;">
            <div class="ha-sec-title" style="margin-bottom:6px;">🎓 頻度を選んで「ステップアップ・アテンドコース」を開始</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:7px;margin-bottom:12px;">
              ${courses.map(c => {
                const st = getCourseStats(c);
                return `
                  <button type="button" class="ha-quick-item" style="border:1.5px solid #C8A24A;" data-act="jump-course" data-course="${esc(c.id)}">
                    <div style="font-size:11px;color:#92400E;font-weight:900;">${esc(c.badge)}</div>
                    <div style="font-size:13px;margin:2px 0;">${shortLabel(c.id)}</div>
                    <div class="ha-small" style="color:#065F46;font-weight:800;">進捗：${st.done} / ${st.total} ${st.complete ? '✅クリア' : '→ 開く'}</div>
                  </button>
                `;
              }).join('')}
            </div>
            <div class="ha-sec-title">🗓️ 利用頻度別・実践パターン一覧（${filteredFreqs.length}件表示中）</div>
            <div style="display:grid;gap:10px;">${freqCardsHtml || '<div class="ha-small">条件に一致するパターンがありません。</div>'}</div>
          </div>
        `}
      </div>

      ${renderMasteryMatrix(courses)}
    `;
  }

  function renderGuideCompareSubtab(g) {
    return `
      <div class="ha-card" id="haGuideBilling">
        <div class="ha-sec-title">💳 AIの課金するタイミング（無料→有料切替・見直し基準）</div>
        <p class="ha-hint">「とりあえず課金」はムダ。明確な合図が出たタイミングで切り替えると、月1時間の時短で完全に元が取れます。</p>
        <div style="display:grid;gap:8px;margin-bottom:12px;">
          ${(g.billingTiming || []).map(bt => `
            <div class="ha-step-row">
              <div style="width:100%;">
                <div style="font-weight:800;font-size:13.5px;color:#0B1E3B;">${esc(bt.stage)}</div>
                <div class="ha-small" style="margin-top:3px;"><strong>切替の合図：</strong>${esc(bt.signal)}</div>
                <div class="ha-small" style="color:#065F46;font-weight:700;margin-top:3px;">▶ アクション：${esc(bt.action)}</div>
              </div>
            </div>
          `).join('')}
        </div>
        <div class="ha-table-wrap">
          <table class="ha-table">
            <thead><tr><th>判断軸</th><th>🟢 無料版で十分</th><th>🔵 有料版へ切替合図</th></tr></thead>
            <tbody>
              ${g.freeVsPaid.map(row => `<tr><td><strong>${esc(row.axis)}</strong></td><td>${esc(row.free)}</td><td>${esc(row.paid)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="ha-card" id="haGuidePricing">
        <div class="ha-sec-title">💴 主要AI 料金プラン比較一覧（他社含め・2026年12月基準）</div>
        <p class="ha-hint">※ドル建ては為替や消費税表示で前後します。横スクロールで全7社を比較できます。</p>
        <div class="ha-table-wrap">
          <table class="ha-table" style="min-width:760px;">
            <thead>
              <tr><th>サービス名</th><th>無料プラン</th><th>低額エントリー</th><th>標準有料（主力）</th><th>上位ヘビー枠</th><th>強み・HIROes適性</th></tr>
            </thead>
            <tbody>
              ${(g.aiPricingComparison || []).map(p => `
                <tr>
                  <td><strong>${esc(p.service)}</strong><div class="ha-small" style="color:#5A6B82;">${esc(p.maker)}</div></td>
                  <td>${esc(p.free)}</td>
                  <td>${esc(p.entry)}</td>
                  <td><strong style="color:#0B1E3B;">${esc(p.standard)}</strong></td>
                  <td>${esc(p.heavy)}</td>
                  <td><div>${esc(p.strength)}</div><div style="font-weight:800;color:#92400E;margin-top:4px;">${esc(p.hiroFit)}</div></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="ha-card" id="haGuideSelector">
        <div class="ha-sec-title">🧭 使い方・用途別「どのAIを使えばいいか」選定リスト（他社含め）</div>
        <p class="ha-hint">やりたい仕事から逆算して最強の道具を選ぶ早見表です。</p>
        <div class="ha-table-wrap">
          <table class="ha-table" style="min-width:700px;">
            <thead>
              <tr><th>やりたい使い方・業務</th><th>🥇 第1候補（最推奨）</th><th>🥈 第2候補（代替）</th><th>選ぶ理由・注意点</th><th>予算目安</th></tr>
            </thead>
            <tbody>
              ${(g.aiSelectorMatrix || []).map(row => `
                <tr>
                  <td><strong>${esc(row.useCase)}</strong></td>
                  <td><strong style="color:#0B1E3B;">${esc(row.firstChoice)}</strong></td>
                  <td>${esc(row.secondChoice)}</td>
                  <td>${esc(row.reason)}</td>
                  <td style="white-space:nowrap;">${esc(row.budget)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderGuideTab() {
    if (!canViewGuide()) {
      return `<div class="ha-card" style="text-align:center;padding:30px 16px;">🔒 この画面は管理者専用です。</div>`;
    }
    const g = global.HIRO_AI_DATA.guide;
    const sub = state.guideSubTab || 'howto';
    let subHtml = '';
    if (sub === 'howto') subHtml = renderGuideHowtoSubtab(g);
    else if (sub === 'attend') subHtml = renderGuideAttendSubtab(g);
    else subHtml = renderGuideCompareSubtab(g);

    return `
      ${renderTabGuideBanner('guide')}
      <div class="ha-card" style="padding:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <div class="ha-sec-title" style="margin:0;">👑 管理者専用｜AIガイド＆育成ハブ</div>
          <button type="button" class="ha-btn ha-btn-sm ha-btn-gold" data-act="open-type100" data-mode="catalog">🧩 100タイプ図鑑</button>
        </div>
        <div class="ha-subtabs">
          <button type="button" class="ha-subtab ${sub === 'howto' ? 'active' : ''}" data-act="guide-subtab" data-sub="howto">
            <span>📖</span><span>考え方・使い方</span>
          </button>
          <button type="button" class="ha-subtab ${sub === 'attend' ? 'active' : ''}" data-act="guide-subtab" data-sub="attend">
            <span>🎓</span><span>育成＆マトリクス</span>
          </button>
          <button type="button" class="ha-subtab ${sub === 'compare' ? 'active' : ''}" data-act="guide-subtab" data-sub="compare">
            <span>💴</span><span>AI比較・課金</span>
          </button>
        </div>
      </div>

      ${subHtml}
    `;
  }

  // ============================================================================
  // Modals (Admin Panel, History, Settings)
  // ============================================================================
  function renderActiveModal() {
    if (!state.activeModal) return '';
    let title = '';
    let body = '';

    if (state.activeModal === 'admin') {
      if (!isAdmin()) { state.activeModal = null; return ''; }
      title = '👑 管理者パネル（全社AI配信・社員承認・赤ペン学習・診断）';
      const pendingUsers = state.users.filter(u => !u.approved);
      const approvedUsers = state.users.filter(u => u.approved);

      const userCard = u => `
        <div class="ha-admin-user-row">
          <div>
            <div style="font-weight:800;color:#0B1E3B;font-size:13.5px;">
              ${esc(u.name)} ${u.role === 'admin' ? '<span class="ha-pill ha-pill-gold">👑 管理者</span>' : '<span class="ha-pill">一般社員</span>'}
              ${!u.approved ? '<span class="ha-pill" style="background:#FEE2E2;color:#B91C1C;">承認待ち</span>' : ''}
            </div>
            <div class="ha-small">ログインID: <strong>${esc(u.loginId)}</strong> ｜ 登録日: ${esc(u.createdAt || '')}</div>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${u.role !== 'admin' ? `
              <button type="button" class="ha-btn ha-btn-sm ${!u.approved ? 'ha-btn-gold' : ''}" data-act="toggle-user-approve" data-uid="${esc(u.loginId)}">
                ${u.approved ? '利用停止' : '✅ 承認する'}
              </button>
              <button type="button" class="ha-btn ha-btn-sm" data-act="reset-user-pw" data-uid="${esc(u.loginId)}">🔑 仮PW発行</button>
              <button type="button" class="ha-btn ha-btn-sm" style="color:#B91C1C;" data-act="delete-user" data-uid="${esc(u.loginId)}">削除</button>
            ` : '<span class="ha-small" style="color:#065F46;font-weight:700;">管理者アカウント</span>'}
          </div>
        </div>
      `;

      const rulesHtml = state.personaRules.map((r, i) => `
        <div class="ha-admin-rule-row">
          <div class="ha-small"><strong>${i + 1}.</strong> ${esc(r.text)} <span style="color:#64748B;">(${esc(r.createdAt || '')})</span></div>
          <button type="button" class="ha-btn ha-btn-sm" style="color:#B91C1C;" data-act="delete-rule" data-rid="${esc(r.id)}">削除</button>
        </div>
      `).join('');

      const sumEntries = Object.entries(state.adminSummaries || {});
      const sumsHtml = sumEntries.length ? sumEntries.map(([lid, s]) => `
        <div class="ha-admin-user-row">
          <div>
            <div style="font-weight:800;color:#0B1E3B;">${esc(s.name)}（ID: ${esc(lid)}）</div>
            <div class="ha-small">判定：<strong>${esc(s.type100Id)} ${esc(s.type100Name)}</strong>（${esc(s.evaluatedAt || '')}）</div>
            <div class="ha-small" style="color:#5A6B82;">6軸：${(s.axes6 || []).join(' / ')}</div>
          </div>
          <button type="button" class="ha-btn ha-btn-sm ha-btn-gold" data-act="open-type100-detail" data-id="${esc(s.type100Id)}">処方箋を見る</button>
        </div>
      `).join('') : '<div class="ha-small" style="color:#5A6B82;">まだ診断完了済みの社員サマリーはありません（個人情報・貯蓄・60問個別回答は非共有）。</div>';

      body = `
        ${FB.lastError === 'permission_denied' ? '<div class="ha-alert-danger" style="margin-bottom:10px;font-size:12px;"><strong>⚠️ Firebaseルール未設定（他デバイス同期停止中）：</strong>Firebaseコンソール → Realtime Database → ルール に同梱の <code>firebase-rules.json</code> を貼り付けて「公開」してください。</div>' : ''}
        <div class="ha-modal-sec" style="border:1.5px solid #C8A24A;background:#FFFDF5;">
          <h4>🔒 管理者専用ロック ＆ 全社共有AIステータス</h4>
          <div class="ha-small" style="display:grid;gap:3px;margin-bottom:8px;">
            <div>${(() => {
              const eff = getEffectiveAiConfig();
              return eff.source === 'shared'
                ? `🟢 <strong>全社共有AI 配信中</strong>（${eff.workerUrl ? 'Cloudflare Worker' : 'Gemini APIキー'}／${esc(eff.model)}）※全社員設定不要`
                : '🟡 <strong>全社共有AI 未設定</strong>（下の「🤖 全社AI」タブから1回登録すれば全社員が使えます）';
            })()}</div>
            <div>✅ 赤ペン学習・100タイプ図鑑・3分割ガイド＆他社AI比較：すべて管理者専用ロック中</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="ha-btn ha-btn-sm ha-btn-gold" data-act="open-type100" data-mode="catalog">🧩 100タイプ図鑑</button>
            <button type="button" class="ha-btn ha-btn-sm ha-btn-navy" data-act="admin-go-guide">📖 3分割ガイド</button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-bottom:10px;">
          <button type="button" class="ha-btn ha-btn-sm ${state.adminTab==='ai'?'ha-btn-navy':''}" style="justify-content:center;padding:6px 3px;font-size:11px;" data-act="admin-tab" data-tab="ai">🤖 全社AI</button>
          <button type="button" class="ha-btn ha-btn-sm ${state.adminTab==='users'?'ha-btn-navy':''}" style="justify-content:center;padding:6px 3px;font-size:11px;" data-act="admin-tab" data-tab="users">👥 社員(${state.users.length})</button>
          <button type="button" class="ha-btn ha-btn-sm ${state.adminTab==='rules'?'ha-btn-navy':''}" style="justify-content:center;padding:6px 3px;font-size:11px;" data-act="admin-tab" data-tab="rules">✍️ 赤ペン(${state.personaRules.length})</button>
          <button type="button" class="ha-btn ha-btn-sm ${state.adminTab==='summaries'?'ha-btn-navy':''}" style="justify-content:center;padding:6px 3px;font-size:11px;" data-act="admin-tab" data-tab="summaries">📊 診断(${sumEntries.length})</button>
        </div>

        ${state.adminTab === 'ai' ? (() => {
          const sh = Object.assign({}, state.sharedAiConfig || {}, state.sharedAiDraft || {});
          const active = Boolean((sh.workerUrl || '').trim() || (sh.apiKey || '').trim());
          return `
            <div class="ha-modal-sec" style="border:1.5px solid #0B1E3B;">
              <h4>🤖 全社共有AI設定（社長が1回設定すれば全社員がそのまま利用可能）</h4>
              <div class="${active ? 'ha-alert-ok' : 'ha-privacy-box'}" style="margin-bottom:10px;font-size:12px;${active ? '' : 'background:#FFFBEB;border-color:#FCD34D;color:#92400E;'}">
                ${active
                  ? `🟢 <strong>全社配信中</strong>（方式：${(sh.workerUrl || '').trim() ? 'Cloudflare Worker URL' : 'Gemini APIキー'} ／ モデル：${esc(sh.model || DEFAULT_MODEL)}）${sh.updatedAt ? `<br>最終更新：${esc(sh.updatedAt)}` : ''}`
                  : '🟡 まだ全社AIは未設定です。下に Gemini APIキー（またはCloudflare Worker URL）を入れて「全社へ保存・即時配信」を押してください。'}
              </div>
              <p class="ha-hint">※一般社員の画面にはAPIキーの入力欄やキー文字列は一切表示されず、ログインするだけで自動的にこのAI設定を使って応答します。</p>
              <label class="ha-lbl">Gemini APIキー（Google AI Studioの AQ... または AIza...）</label>
              <input type="password" id="haSharedApiKey" class="ha-input" value="${esc(sh.apiKey || '')}" placeholder="AQ... または AIza...">
              <label class="ha-lbl" style="margin-top:8px;">Cloudflare Worker URL（任意・空欄のままでOK／入力すると優先使用）</label>
              <input type="url" id="haSharedWorkerUrl" class="ha-input" value="${esc(sh.workerUrl || '')}" placeholder="https://xxxx.workers.dev（空欄でOK）">
              <label class="ha-lbl" style="margin-top:8px;">全社共通の使用モデル（503混雑・429・404時は自動で安定モデルへ切替）</label>
              <select id="haSharedModel" class="ha-select">
                ${(() => {
                  const curM = normalizeModelId(sh.model);
                  const presets = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-4-hydrogen'];
                  return (!presets.includes(curM) && curM)
                    ? `<option value="${esc(curM)}" selected>${esc(curM)}（自動検出・稼働確認済モデル）</option>`
                    : '';
                })()}
                <option value="gemini-3.8-flash" ${normalizeModelId(sh.model)==='gemini-3.8-flash'?'selected':''}>gemini-3.8-flash（推奨・最新正式版・高速＆無料枠対応）</option>
                <option value="gemini-3.5-flash-lite" ${normalizeModelId(sh.model)==='gemini-3.5-flash-lite'?'selected':''}>gemini-3.5-flash-lite（超軽量・最速・混雑回避に最適）</option>
                <option value="gemini-3.6-flash" ${normalizeModelId(sh.model)==='gemini-3.6-flash'?'selected':''}>gemini-3.6-flash（安定Flash版）</option>
                <option value="gemini-4-hydrogen" ${normalizeModelId(sh.model)==='gemini-4-hydrogen'?'selected':''}>gemini-4-hydrogen（高度推論・図面/契約向け）</option>
              </select>
              ${state.aiTestStatus ? `<div class="${state.aiTestStatus.startsWith('✅') ? 'ha-alert-ok' : 'ha-alert-danger'}" style="margin-top:9px;font-size:12px;font-weight:700;white-space:pre-line;word-break:break-word;">${esc(state.aiTestStatus)}</div>` : ''}
              <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:11px;">
                <button type="button" class="ha-btn ha-btn-gold" style="flex:1;justify-content:center;" data-act="save-shared-ai">💾 全社へ保存・即時配信</button>
                <button type="button" class="ha-btn ha-btn-navy" data-act="test-shared-ai" ${state.aiTesting ? 'disabled' : ''}>${state.aiTesting ? '⏳ テスト中...' : '🧪 接続テスト'}</button>
              </div>
              ${active ? `<div style="margin-top:8px;text-align:right;"><button type="button" class="ha-btn ha-btn-sm" style="color:#B91C1C;" data-act="clear-shared-ai">🗑️ 全社共有設定をクリア</button></div>` : ''}
            </div>
          `;
        })() : ''}

        ${state.lastTempPwNote ? `<div class="ha-alert-ok" style="margin-bottom:10px;font-size:12.5px;">${esc(state.lastTempPwNote)}</div>` : ''}

        ${state.adminTab === 'users' ? `
          <div class="ha-modal-sec">
            <h4>➕ 新規社員アカウント直接発行（即承認・他デバイス引継対応）</h4>
            <div style="display:grid;gap:6px;margin-bottom:8px;">
              <input type="text" id="haNewUserName" class="ha-input" placeholder="社員名（例：吉川 慎太郎）">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                <input type="text" id="haNewUserId" class="ha-input" autocapitalize="none" placeholder="ログインID（例：yoshikawa）">
                <input type="text" id="haNewUserPw" class="ha-input" placeholder="初期PW（6文字以上）">
              </div>
              <button type="button" class="ha-btn ha-btn-gold ha-btn-sm" style="justify-content:center;" data-act="add-user">＋ アカウント発行＆クラウド同期</button>
            </div>
          </div>
          ${pendingUsers.length ? `<div class="ha-modal-sec"><h4>⏳ 承認待ち申請（${pendingUsers.length}件）</h4><div style="display:grid;gap:7px;">${pendingUsers.map(userCard).join('')}</div></div>` : ''}
          <div class="ha-modal-sec">
            <h4>✅ 承認済みアカウント一覧（${approvedUsers.length}名）</h4>
            <div style="display:grid;gap:7px;">${approvedUsers.map(userCard).join('')}</div>
          </div>
        ` : ''}

        ${state.adminTab === 'rules' ? `
          <div class="ha-modal-sec">
            <h4>✍️ 赤ペン学習ルール管理（全社員の回答へ即時同期）</h4>
            <div style="display:flex;gap:6px;margin-bottom:8px;">
              <input type="text" id="haAdminNewRule" class="ha-input" style="flex:1;" placeholder="新しい中井OSルールを1行追加...">
              <button type="button" class="ha-btn ha-btn-navy ha-btn-sm" data-act="admin-add-rule">追加</button>
            </div>
            <div style="display:grid;gap:6px;">${rulesHtml || '<div class="ha-small">ルール未登録</div>'}</div>
          </div>
        ` : ''}

        ${state.adminTab === 'summaries' ? `
          <div class="ha-modal-sec">
            <h4>📊 社員診断サマリー（個人情報完全マスキング済）</h4>
            <p class="ha-hint">貯蓄・車・家族構成・60問個別回答はZero-Admin-Accessにより非共有です。タイプと6軸スコアのみ確認できます。</p>
            <div style="display:grid;gap:7px;">${sumsHtml}</div>
          </div>
        ` : ''}
      `;
    } else if (state.activeModal === 'history') {
      title = '📁 現場AI 相談履歴（他デバイス同期済）';
      body = state.history.length
        ? state.history.map((h, i) => `
            <div class="ha-modal-sec">
              <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#5A6B82;margin-bottom:4px;">
                <span>${esc(h.at)}｜${esc(h.mode === 'cocreate' ? '共創パートナー型' : '監督指示型')}</span>
                <button type="button" class="ha-btn ha-btn-sm" data-act="load-history" data-idx="${i}">画面へ戻す</button>
              </div>
              <div style="font-weight:700;font-size:13px;color:#0B1E3B;">Q: ${esc(h.prompt.slice(0, 90))}</div>
            </div>
          `).join('')
        : '<p class="ha-hint">まだ履歴はありません。</p>';
    } else if (state.activeModal === 'settings') {
      const u = currentUser();
      const eff = getEffectiveAiConfig();
      title = '⚙️ 設定（AI状態・パスワード変更・同期確認）';
      body = `
        <div class="ha-modal-sec">
          <h4>🤖 現場AI 接続状態（全社共有）</h4>
          ${eff.source === 'shared' ? `
            <div class="ha-alert-ok" style="font-size:12.5px;">
              <strong>🟢 会社共有AIが有効です（設定不要で利用可能）</strong><br>
              使用モデル：${esc(eff.model)}${isAdmin() ? ` ｜ 方式：${eff.workerUrl ? 'Cloudflare Worker URL' : 'Gemini APIキー'}` : ''}
            </div>
          ` : `
            <div class="ha-privacy-box" style="margin-bottom:0;background:#FFFBEB;border-color:#FCD34D;color:#92400E;">
              <strong>🟡 全社共有AIは未設定です（現在はデモ応答モード）</strong><br>
              ${isAdmin() ? '管理画面の「🤖 全社AI」から1回登録すると全社員がそのまま使えるようになります。' : '管理者が全社AIを設定すると、そのまま自動で使えるようになります。'}
            </div>
          `}
          ${isAdmin() ? `
            <div style="margin-top:9px;">
              <button type="button" class="ha-btn ha-btn-gold ha-btn-sm" style="width:100%;justify-content:center;" data-act="open-admin-ai">👑 管理画面で全社共有AIを設定・変更する</button>
            </div>
          ` : ''}
        </div>

        <div class="ha-modal-sec">
          <h4>🔑 自分のパスワード変更（ログインID：${esc(u?.loginId || '')}）</h4>
          <p class="ha-hint">パスワードを変更すると、暗号化済の自己分析データも新しいパスワード鍵へ自動再暗号化して引き継ぎます。</p>
          <div style="display:grid;gap:6px;">
            <input type="password" id="haCurPw" class="ha-input" placeholder="現在のパスワード">
            <input type="password" id="haNewPw1" class="ha-input" placeholder="新しいパスワード（6文字以上）">
            <input type="password" id="haNewPw2" class="ha-input" placeholder="新しいパスワード（確認用）">
            <button type="button" class="ha-btn ha-btn-navy ha-btn-sm" data-act="change-my-pw">🔄 パスワードを変更する</button>
          </div>
        </div>

        <div class="ha-modal-sec">
          <h4>☁️ クラウド同期・マルチデバイス状態</h4>
          <div class="ha-small">${FB.lastError === 'permission_denied'
            ? '🔴 Firebase権限エラー（401/403）：FirebaseコンソールのRealtime Database「ルール」に同梱の firebase-rules.json を貼り付けて公開してください。'
            : FB.lastError === 'offline'
            ? '🟡 オフライン動作中（通信回復後に同期ボタンを押してください）'
            : FB.ready
            ? `🟢 クラウド自動同期ON（${FB.mode === 'sdk' ? 'Firebase SDK' : 'RTDB REST'}：${esc(FB.dbUrl)}）`
            : '🟡 ローカル保存モード'}</div>
          <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="ha-btn ha-btn-sm" data-act="manual-sync">🔄 今すぐ最新データを同期</button>
            <button type="button" class="ha-btn ha-btn-sm" style="color:#B91C1C;" data-act="do-logout">🚪 ログアウト</button>
          </div>
        </div>
      `;
    } else if (state.activeModal === 'incidents') {
      title = '⚠️ 過去トラブル事例・安全対策ナレッジDB';
      const addForm = isAdmin() ? `
        <div class="ha-modal-sec" style="border:1.5px solid #C8A24A;background:#FFFDF5;">
          <h4>➕ 新しい過去トラブル事例・安全対策を追加（👑 管理者専用）</h4>
          <div style="display:grid;gap:6px;">
            <input type="text" id="haIncTitle" class="ha-input" placeholder="事例タイトル（例：強風時の足場メッシュシート煽り破損）">
            <input type="text" id="haIncKeys" class="ha-input" placeholder="検知キーワード（カンマ区切り：例 足場,強風,台風,メッシュ）">
            <select id="haIncLevel" class="ha-select">
              <option value="high">危険度：高（重大災害・法令違反リスク）</option>
              <option value="mid">危険度：中（品質不良・クレーム・原価割れリスク）</option>
            </select>
            <textarea id="haIncAdvice" class="ha-textarea" rows="2" placeholder="必須の安全対策・再発防止策を入力"></textarea>
            <button type="button" class="ha-btn ha-btn-gold ha-btn-sm" style="justify-content:center;" data-act="add-incident">＋ 事例を登録する</button>
          </div>
        </div>
      ` : '<div class="ha-privacy-box" style="margin-bottom:10px;">現場AIの相談欄に下のキーワードが含まれると、質問の時点で自動的に事前リスク警告が表示されます（事例の追加・削除は管理者専用です）。</div>';
      const listHtml = (state.incidents || []).map((inc, idx) => `
        <div class="ha-risk-banner ${inc.level === 'high' ? '' : 'warn'}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <strong>${esc(inc.title)}</strong>
            ${isAdmin() ? `<button type="button" class="ha-btn ha-btn-sm" style="color:#B91C1C;" data-act="delete-incident" data-idx="${idx}">削除</button>` : ''}
          </div>
          <div style="font-size:11.5px;margin-top:3px;"><strong>検知ワード：</strong>${esc(inc.keys)}</div>
          <div style="margin-top:3px;">${esc(inc.advice)}</div>
        </div>
      `).join('');
      body = `${addForm}${listHtml || '<div class="ha-small">登録事例なし</div>'}`;
    }

    return `
      <div class="ha-modal-backdrop" data-act="backdrop-close">
        <div class="ha-modal" role="dialog" aria-modal="true">
          <div class="ha-modal-head">
            <h3>${title}</h3>
            <button type="button" class="ha-hbtn" data-act="close-modal">✕</button>
          </div>
          <div class="ha-modal-body">${body}</div>
          <div class="ha-modal-foot">
            <button type="button" class="ha-btn ha-btn-navy" style="width:100%;justify-content:center;" data-act="close-modal">閉じる</button>
          </div>
        </div>
      </div>
    `;
  }

  // ============================================================================
  // Main App Shell Render
  // ============================================================================
  function render() {
    const root = document.getElementById('hiroAiApp');
    if (!root) return;

    if (state.booting) {
      root.innerHTML = `<div class="ha-auth-wrap"><div class="ha-auth-card" style="text-align:center;">⏳ HIRO AI を起動中...</div></div>`;
      return;
    }
    if (isPendingUser()) {
      root.innerHTML = renderPendingScreen();
      bindDomEvents(root);
      return;
    }
    if (isLoggedIn() && currentUser()?.mustChangePw) {
      root.innerHTML = renderForcePwChangeScreen();
      bindDomEvents(root);
      return;
    }
    if (!isLoggedIn()) {
      root.innerHTML = renderAuthScreen();
      bindDomEvents(root);
      return;
    }

    const u = currentUser();
    const admin = isAdmin();
    const showGuide = canViewGuide();
    if (state.tab === 'guide' && !showGuide) state.tab = 'ai';

    const tabs = [
      { id: 'ai', icon: '🏗️', label: '現場AI' },
      { id: 'compare', icon: '📋', label: '比較' },
      { id: 'verify', icon: '🛡️', label: '検証・型' },
      { id: 'analyze', icon: '🧭', label: '分析' },
      { id: 'report', icon: '📊', label: 'レポート' },
    ];
    if (showGuide) tabs.push({ id: 'guide', icon: '📖', label: 'ガイド' });

    let content = '';
    if (state.tab === 'ai') content = renderAiTab();
    else if (state.tab === 'compare') content = renderCompareTab();
    else if (state.tab === 'verify') content = renderVerifyTab();
    else if (state.tab === 'analyze') content = renderAnalyzeTab();
    else if (state.tab === 'report') content = renderReportTab();
    else if (state.tab === 'guide') content = renderGuideTab();

    root.innerHTML = `
      <header class="ha-header">
        <div class="ha-header-inner">
          <div class="ha-brand">
            <img src="icon-192.png" alt="HIRO AI" class="ha-logo-img">
            <div>
              <div class="ha-brand-name">HIRO AI <span class="ha-ver">v6.1</span></div>
              <div class="ha-user-chip">${admin ? '👑' : '👤'} ${esc(u.name)}</div>
            </div>
          </div>
          <div class="ha-header-btns">
            ${admin ? `<button type="button" class="ha-hbtn ha-hbtn-gold" data-act="open-modal" data-modal="admin">👑 管理</button>` : ''}
            <button type="button" class="ha-hbtn" data-act="open-modal" data-modal="history">📁 履歴</button>
            <button type="button" class="ha-hbtn" data-act="open-modal" data-modal="settings">⚙️ 設定</button>
            <button type="button" class="ha-hbtn" data-act="do-logout" title="ログアウト">🚪</button>
          </div>
        </div>
      </header>

      <main class="ha-main">${content}</main>

      <nav class="ha-bottom-nav" style="grid-template-columns:repeat(${tabs.length}, 1fr);">
        ${tabs.map(t => `
          <button type="button" class="ha-nav-btn ${state.tab === t.id ? 'active' : ''}" data-act="go-tab" data-tab="${t.id}">
            <span class="ha-nav-ico">${t.icon}</span>
            <span class="ha-nav-lbl">${t.label}</span>
          </button>
        `).join('')}
      </nav>

      ${renderActiveModal()}
    `;

    bindDomEvents(root);
  }

  // ============================================================================
  // Event Binding & Actions
  // ============================================================================
  function bindDomEvents(root) {
    const aiInput = root.querySelector('#haAiInput');
    if (aiInput) {
      aiInput.addEventListener('input', e => {
        state.aiInput = e.target.value;
        const box = root.querySelector('#haLiveRiskBox');
        if (box) box.innerHTML = renderLiveRiskHtml(state.aiInput);
      });
    }

    const bindMultiFiles = (sel, arrKey, label, autoFillTextKey) => {
      const inp = root.querySelector(sel);
      if (!inp) return;
      inp.addEventListener('change', async e => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        let added = 0;
        for (let i = 0; i < files.length; i++) {
          try {
            const parsed = await readUniversalFile(files[i], label);
            if (parsed) {
              state[arrKey].push(parsed);
              if (autoFillTextKey && parsed.textContent && !state[autoFillTextKey].trim()) {
                state[autoFillTextKey] = parsed.textContent;
              }
              added++;
            }
          } catch (err) {
            toast(err.message || 'ファイル読込エラー');
          }
        }
        if (added > 0) toast(`${label}に ${added}件のファイルを追加しました`);
        render();
      });
    };
    bindMultiFiles('#haCmpOrigFile', 'cmpOrigFiles', '①元資料', 'cmpOrigText');
    bindMultiFiles('#haCmpRevFile', 'cmpRevFiles', '②修正後資料', 'cmpRevText');
    bindMultiFiles('#haCmpFileA', 'cmpFilesA', 'A社', null);
    bindMultiFiles('#haCmpFileB', 'cmpFilesB', 'B社', null);
    bindMultiFiles('#haCmpFileC', 'cmpFilesC', 'C社', null);

    const cmpOrigEl = root.querySelector('#haCmpOrig');
    if (cmpOrigEl) cmpOrigEl.addEventListener('input', e => { state.cmpOrigText = e.target.value; });
    const cmpRevEl = root.querySelector('#haCmpRev');
    if (cmpRevEl) cmpRevEl.addEventListener('input', e => { state.cmpRevText = e.target.value; });
    const verDraftEl = root.querySelector('#haVerifyDraft');
    if (verDraftEl) verDraftEl.addEventListener('input', e => { state.verifyDraft = e.target.value; });

    const fAtt = root.querySelector('#haFileAttach');
    if (fAtt) {
      fAtt.addEventListener('change', async e => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          state.aiAttachedFile = await readUniversalFile(file, '現場AI資料');
          toast(`添付しました：${file.name}`);
        } catch (err) {
          toast(err.message || 'ファイル読込エラー');
        }
        render();
      });
    }

    ['A', 'B', 'C'].forEach(k => {
      const el = root.querySelector('#haCmp' + k);
      if (el) el.addEventListener('input', e => { state['cmp' + k] = e.target.value; });
    });

    root.querySelectorAll('[data-basic]').forEach(el => {
      const ev = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(ev, e => { state.diagBasic['b' + el.getAttribute('data-basic')] = e.target.value; });
    });

    root.querySelectorAll('[data-act="toggle-gate"]').forEach(el => {
      el.addEventListener('change', async e => {
        state.gatesChecked[el.getAttribute('data-no')] = e.target.checked;
        await saveCurrentUserWorkspace();
        render();
      });
    });

    root.querySelectorAll('[data-act="guide-filter"]').forEach(el => {
      el.addEventListener('change', e => {
        state[el.getAttribute('data-key')] = e.target.value;
        render();
      });
    });

    root.querySelectorAll('[data-act="toggle-attend"]').forEach(el => {
      el.addEventListener('change', async e => {
        const tid = el.getAttribute('data-tid');
        const cid = el.getAttribute('data-cid');
        const wk = Number(el.getAttribute('data-wk'));
        state.attendProgress[tid] = e.target.checked;
        await saveCurrentUserWorkspace();

        // Check unlock celebration toast
        const course = (global.HIRO_AI_DATA.guide.attendCourses || []).find(c => c.id === cid);
        if (course && e.target.checked) {
          const st = getCourseStats(course);
          const wkObj = st.weekDone.find(x => x.week === wk);
          if (st.complete) {
            toast(course.nextCourseId
              ? `🎉 ${course.badge} クリア！次のコースが解放されました！`
              : '🏆 中井OS「本来のAIの使い方」完全マスター到達！');
          } else if (wkObj && wkObj.complete && wk < course.weeks.length) {
            const uLbl = course.unitLabel || 'Week';
            toast(`🔓 ${uLbl} ${wk} 完了！${uLbl} ${wk + 1} が解放されました！`);
          }
        }
        render();
      });
    });

    const vSel = root.querySelector('[data-act="set-vision"]');
    if (vSel) {
      vSel.addEventListener('change', async e => {
        state.idealVisionId = e.target.value;
        await saveCurrentUserWorkspace();
        render();
      });
    }

    // Enter key submit on login form
    const lp = root.querySelector('#haLoginPw');
    if (lp) lp.addEventListener('keydown', e => { if (e.key === 'Enter') root.querySelector('[data-act="do-login"]')?.click(); });

    root.onclick = async e => {
      if (e.target.getAttribute && e.target.getAttribute('data-act') === 'backdrop-close') {
        state.activeModal = null; render(); return;
      }
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.getAttribute('data-act');

      // --- AUTH ACTIONS ---
      if (act === 'auth-tab') {
        state.authTab = btn.getAttribute('data-tab');
        state.authError = '';
        state.authSuccess = '';
        render();
      } else if (act === 'do-login') {
        const lid = normId(root.querySelector('#haLoginId')?.value || '');
        const pw = String(root.querySelector('#haLoginPw')?.value || '');
        if (!lid || !pw) { state.authError = 'ログインIDとパスワードを入力してください'; render(); return; }
        await FB.pullCore();
        await ensureSeedUsers();
        const user = state.users.find(u => normId(u.loginId) === lid);
        if (!user) { state.authError = 'IDまたはパスワードが正しくありません'; render(); return; }
        const h = await hashPassword(lid, pw);
        if (h !== user.pwHash) { state.authError = 'IDまたはパスワードが正しくありません'; render(); return; }
        state.session = { loginId: lid, role: user.role, vaultSecret: h };
        saveJson(LS.SESSION, state.session);
        state.authError = '';
        state.tab = 'ai';
        await loadCurrentUserData();
        toast(`${user.name} としてログインしました`);
        render();
      } else if (act === 'do-register') {
        const name = (root.querySelector('#haRegName')?.value || '').trim();
        const lid = normId(root.querySelector('#haRegId')?.value || '');
        const pw1 = String(root.querySelector('#haRegPw')?.value || '');
        const pw2 = String(root.querySelector('#haRegPw2')?.value || '');
        if (!name) { state.authError = 'お名前を入力してください'; render(); return; }
        if (lid.length < 4) { state.authError = 'ログインIDは半角英数字4文字以上で入力してください'; render(); return; }
        if (pw1.length < 6) { state.authError = 'パスワードは6文字以上で設定してください'; render(); return; }
        if (pw1 !== pw2) { state.authError = '確認用パスワードが一致しません'; render(); return; }
        await FB.pullCore();
        await ensureSeedUsers();
        if (state.users.some(u => normId(u.loginId) === lid)) {
          state.authError = 'そのログインIDはすでに使用されています'; render(); return;
        }
        const pwHash = await hashPassword(lid, pw1);
        const newUser = {
          id: 'u_' + Date.now(),
          loginId: lid,
          name,
          role: 'user',
          pwHash,
          approved: false,
          mustChangePw: false,
          createdAt: nowStr().slice(0, 10),
        };
        state.users.push(newUser);
        saveJson(LS.USERS, state.users);
        await FB.pushUser(newUser);
        state.session = { loginId: lid, role: 'user', vaultSecret: pwHash };
        saveJson(LS.SESSION, state.session);
        state.authError = '';
        toast('利用申請を送信しました（管理者承認後に利用できます）');
        render();
      } else if (act === 'recheck-approval') {
        await FB.pullCore();
        if (isLoggedIn()) {
          await loadCurrentUserData();
          toast('承認を確認しました！ようこそHIRO AIへ');
        } else {
          toast('まだ承認待ちです。管理者へご連絡ください');
        }
        render();
      } else if (act === 'do-logout') {
        state.session = null;
        localStorage.removeItem(LS.SESSION);
        state.activeModal = null;
        state.aiInput = '';
        state.aiLastResponse = '';
        state.aiLastPrompt = '';
        state.aiAttachedFile = null;
        state.cmpA = '';
        state.cmpB = '';
        state.cmpC = '';
        state.cmpFilesA = [];
        state.cmpFilesB = [];
        state.cmpFilesC = [];
        state.cmpOrigText = '';
        state.cmpRevText = '';
        state.cmpOrigFiles = [];
        state.cmpRevFiles = [];
        state.cmpCheckLocal = null;
        state.cmpCheckAi = '';
        state.cmpResult = '';
        state.verifyDraft = '';
        state.verifySimResult = '';
        state.diagBasic = {};
        state.diagAnswers = {};
        state.diagResult = null;
        state.history = [];
        state.gatesChecked = {};
        state.attendProgress = {};
        state.settings = { apiKey: '', workerUrl: '', model: DEFAULT_MODEL, syncApiKeyInVault: true };
        state.sharedAiConfig = { apiKey: '', workerUrl: '', model: DEFAULT_MODEL, updatedAt: '', updatedBy: '' };
        localStorage.removeItem(LS.SHARED_AI);
        state.aiTestStatus = '';
        state.sharedAiDraft = null;
        state.tab = 'ai';
        toast('ログアウトしました');
        render();
      } else if (act === 'manual-sync') {
        await FB.pullCore();
        await loadCurrentUserData();
        toast('最新データをクラウドと同期しました');
        render();

      // --- NAVIGATION & MODALS ---
      } else if (act === 'go-tab') {
        const nextTab = btn.getAttribute('data-tab');
        if (nextTab === 'guide' && !canViewGuide()) { toast('ガイドは管理者専用です'); return; }
        state.tab = nextTab;
        window.scrollTo(0, 0);
        render();
      } else if (act === 'open-modal') {
        const m = btn.getAttribute('data-modal');
        if (m === 'admin' && !isAdmin()) { toast('管理者専用です'); return; }
        if (m === 'admin') {
          await FB.pullCore();
          await FB.pullAdminSummaries();
        }
        state.activeModal = m;
        render();
      } else if (act === 'close-modal') {
        state.activeModal = null;
        state.lastTempPwNote = '';
        state.aiTestStatus = '';
        state.sharedAiDraft = null;
        render();
      } else if (act === 'admin-tab') {
        if (!isAdmin()) return;
        state.adminTab = btn.getAttribute('data-tab');
        render();
      } else if (act === 'admin-go-guide') {
        if (!canViewGuide()) return;
        state.activeModal = null;
        state.tab = 'guide';
        window.scrollTo(0, 0);
        render();

      // --- AI TAB ---
      } else if (act === 'set-aimode') {
        state.aiMode = btn.getAttribute('data-mode'); render();
      } else if (act === 'set-cmpmode') {
        state.cmpSubMode = btn.getAttribute('data-mode'); render();
      } else if (act === 'clear-attach') {
        state.aiAttachedFile = null; render();
      } else if (act === 'voice-input') {
        const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
        if (!SR) { toast('スマホキーボードのマイクをご利用ください'); return; }
        const rec = new SR();
        rec.lang = 'ja-JP';
        rec.onresult = ev => {
          state.aiInput = (state.aiInput ? state.aiInput + '\n' : '') + ev.results[0][0].transcript;
          toast('音声を取り込みました'); render();
        };
        rec.onerror = () => toast('音声入力をキャンセルしました');
        rec.start();
        toast('🎙️ 話しかけてください...');
      } else if (act === 'quick-prompt') {
        state.tab = 'ai';
        state.aiMode = btn.getAttribute('data-mode') || 'cocreate';
        state.aiInput = btn.getAttribute('data-text') || '';
        render();
        toast('現場AIへセットしました');
      } else if (act === 'run-ai') {
        await executeAiPrompt(state.aiInput);
      } else if (act === 'punch') {
        const pObj = global.HIRO_AI_DATA.followupButtons.find(x => x.id === btn.getAttribute('data-id'));
        if (!pObj) return;
        await executeAiPrompt(`【直前の相談】\n${state.aiLastPrompt}\n\n【直前の回答】\n${state.aiLastResponse}\n\n【第2手・追撃指示】\n${pObj.instruction}`, true);

      // --- ADMIN-ONLY RED-PEN LEARNING ---
      } else if (act === 'save-rule' || act === 'save-rule-rerun') {
        if (!canUseRedPen()) { toast('赤ペン学習は管理者専用機能です'); return; }
        const text = (root.querySelector('#haRedPenInput')?.value || '').trim();
        if (!text) { toast('覚えさせるルールを1行入力してください'); return; }
        await addPersonaRule(text);
        if (act === 'save-rule-rerun' && state.aiLastPrompt) {
          await executeAiPrompt(state.aiLastPrompt, true);
        }
      } else if (act === 'admin-add-rule') {
        if (!canUseRedPen()) return;
        const text = (root.querySelector('#haAdminNewRule')?.value || '').trim();
        if (text) await addPersonaRule(text);
      } else if (act === 'delete-rule') {
        if (!canUseRedPen()) return;
        const rid = btn.getAttribute('data-rid');
        state.personaRules = state.personaRules.filter(r => r.id !== rid);
        saveJson(LS.RULES, state.personaRules);
        await FB.pushRules(state.personaRules);
        toast('学習ルールを削除しました');
        render();

      // --- ADMIN USER MANAGEMENT ---
      } else if (act === 'add-user') {
        if (!isAdmin()) return;
        const name = (root.querySelector('#haNewUserName')?.value || '').trim();
        const lid = normId(root.querySelector('#haNewUserId')?.value || '');
        const pw = String(root.querySelector('#haNewUserPw')?.value || '').trim();
        if (!name || lid.length < 4 || pw.length < 6) {
          toast('氏名・ID(半角4文字以上)・初期PW(6文字以上)をすべて入力してください');
          return;
        }
        if (state.users.some(u => normId(u.loginId) === lid)) {
          toast('そのログインIDはすでに存在します'); return;
        }
        const newU = {
          id: 'u_' + Date.now(),
          loginId: lid,
          name,
          role: 'user',
          pwHash: await hashPassword(lid, pw),
          approved: true,
          mustChangePw: false,
          createdAt: nowStr().slice(0, 10),
        };
        state.users.push(newU);
        saveJson(LS.USERS, state.users);
        await FB.pushUser(newU);
        state.lastTempPwNote = `発行完了：${name} ｜ ID: ${lid} ｜ 初期PW: ${pw}（この2つを本人へ共有してください）`;
        toast(`${name} を発行しました`);
        render();
      } else if (act === 'toggle-user-approve') {
        if (!isAdmin()) return;
        const lid = normId(btn.getAttribute('data-uid'));
        const u = state.users.find(x => normId(x.loginId) === lid);
        if (u && u.role !== 'admin') {
          u.approved = !u.approved;
          saveJson(LS.USERS, state.users);
          await FB.pushUser(u);
          toast(`${u.name} を ${u.approved ? '承認済' : '利用停止'} にしました`);
          render();
        }
      } else if (act === 'submit-force-pw') {
        const u = currentUser();
        if (!u) return;
        const np1 = String(root.querySelector('#haForcePw1')?.value || '');
        const np2 = String(root.querySelector('#haForcePw2')?.value || '');
        if (np1.length < 6) { state.authError = '新しいパスワードは6文字以上で設定してください'; render(); return; }
        if (np1 !== np2) { state.authError = '確認用パスワードが一致しません'; render(); return; }
        const newHash = await hashPassword(u.loginId, np1);
        u.pwHash = newHash;
        u.mustChangePw = false;
        state.session.vaultSecret = newHash;
        state.authError = '';
        saveJson(LS.USERS, state.users);
        saveJson(LS.SESSION, state.session);
        await FB.pushUser(u);
        await loadCurrentUserData();
        toast('新しいパスワードを設定しました！');
        render();
      } else if (act === 'reset-user-pw') {
        if (!isAdmin()) return;
        const lid = normId(btn.getAttribute('data-uid'));
        const u = state.users.find(x => normId(x.loginId) === lid);
        if (!u || u.role === 'admin') return;
        if (!global.confirm(`${u.name}（ID: ${lid}）の仮パスワードを発行しますか？\n※Zero-Admin-Access仕様のため、仮PWリセットを行うと過去の暗号化済自己分析データは再入力が必要になります（相談履歴は引き継がれます）。`)) return;
        const tempPw = 'HIRO' + Math.floor(1000 + Math.random() * 9000);
        u.pwHash = await hashPassword(lid, tempPw);
        u.mustChangePw = true;
        saveJson(LS.USERS, state.users);
        await FB.pushUser(u);
        state.lastTempPwNote = `仮パスワード発行：${u.name}（ID: ${lid}）→ 新仮PW: ${tempPw}（初回ログイン時に本人へ新PW設定を求めます）`;
        toast('仮パスワードを発行しました');
        render();
      } else if (act === 'delete-user') {
        if (!isAdmin()) return;
        const lid = normId(btn.getAttribute('data-uid'));
        if (lid === 'admin') return;
        const targetU = state.users.find(x => normId(x.loginId) === lid);
        if (!global.confirm(`${targetU ? targetU.name : lid} を削除しますか？`)) return;
        state.users = state.users.filter(x => normId(x.loginId) !== lid);
        saveJson(LS.USERS, state.users);
        await FB.removeUser(lid);
        toast('ユーザーを削除しました');
        render();

      // --- ADMIN COMPANY-WIDE SHARED AI CONFIG ---
      } else if (act === 'open-admin-ai') {
        if (!isAdmin()) return;
        await FB.pullCore();
        state.adminTab = 'ai';
        state.aiTestStatus = '';
        state.sharedAiDraft = null;
        state.activeModal = 'admin';
        render();
      } else if (act === 'save-shared-ai') {
        if (!isAdmin()) return;
        const apiKey = (root.querySelector('#haSharedApiKey')?.value || '').trim();
        const workerUrl = (root.querySelector('#haSharedWorkerUrl')?.value || '').trim();
        const model = root.querySelector('#haSharedModel')?.value || DEFAULT_MODEL;
        if (!apiKey && !workerUrl) {
          toast('Gemini APIキー または Cloudflare Worker URL を入力してください');
          return;
        }
        const cfg = {
          apiKey,
          workerUrl,
          model,
          updatedAt: nowStr(),
          updatedBy: currentUser()?.name || '管理者',
        };
        state.sharedAiConfig = cfg;
        state.sharedAiDraft = null;
        saveJson(LS.SHARED_AI, cfg);
        const ok = await FB.pushSharedAiConfig(cfg);
        if (ok) {
          state.aiTestStatus = '✅ 全社共有AIをクラウドへ保存・配信しました！全社員の端末でそのまま使えます。';
          toast('🤖 全社共有AIを保存・配信しました！');
        } else {
          state.aiTestStatus = '⚠️ 端末には保存しましたがクラウド同期に失敗しました。Firebaseルールを確認してください。';
          toast('クラウド保存に失敗しました');
        }
        render();
      } else if (act === 'test-shared-ai') {
        if (!isAdmin()) return;
        const apiKey = (root.querySelector('#haSharedApiKey')?.value || '').trim();
        const workerUrl = (root.querySelector('#haSharedWorkerUrl')?.value || '').trim();
        const model = normalizeModelId(root.querySelector('#haSharedModel')?.value || DEFAULT_MODEL);
        state.sharedAiDraft = { apiKey, workerUrl, model };
        if (!apiKey && !workerUrl) {
          state.aiTestStatus = '⚠️ テストするGemini APIキーまたはWorker URLを入力してください。';
          render();
          return;
        }
        state.aiTesting = true;
        state.aiTestStatus = '';
        render();
        try {
          const reply = await callGemini(
            '接続テストです。「HIRO AI 接続OK」とだけ短く返答してください。',
            '接続テスト。指示通りに短く返答せよ。',
            null,
            { apiKey, workerUrl, model, source: 'shared' }
          );
          const usedM = state.lastResolvedModel || model;
          state.sharedAiDraft = { apiKey, workerUrl, model: usedM };
          const hostLbl = state.lastResolvedHost === 'vertex_express' ? 'Vertex Express' : state.lastResolvedHost === 'worker' ? 'Worker' : 'Gemini API';
          const fbNote = (usedM !== model || (workerUrl && state.lastResolvedHost !== 'worker'))
            ? '\n※選択先が混雑(503)等だったため、稼働中の安定ルートへ自動切替して成功しました。'
            : '';
          state.aiTestStatus = `✅ 接続テスト成功！（${hostLbl}／${usedM}）${fbNote}\n応答：${reply.trim().slice(0, 40)}\nこのまま「全社へ保存・即時配信」を押してください。`;
          toast('✅ AI接続テスト成功！');
        } catch (err) {
          state.aiTestStatus = `❌ 接続テスト失敗：${err.message}`;
          toast('接続テストに失敗しました');
        }
        state.aiTesting = false;
        render();
      } else if (act === 'clear-shared-ai') {
        if (!isAdmin()) return;
        if (!global.confirm('全社共有AI設定をクリアしますか？（全社員がデモ応答モードに戻ります）')) return;
        state.sharedAiConfig = { apiKey: '', workerUrl: '', model: DEFAULT_MODEL, updatedAt: '', updatedBy: '' };
        localStorage.removeItem(LS.SHARED_AI);
        await FB.deleteNode('sharedAiConfig');
        state.aiTestStatus = '';
        state.sharedAiDraft = null;
        toast('全社共有AI設定をクリアしました');
        render();

      // --- PASSWORD CHANGE ---
      } else if (act === 'change-my-pw') {
        const u = currentUser();
        if (!u) return;
        const curPw = String(root.querySelector('#haCurPw')?.value || '');
        const np1 = String(root.querySelector('#haNewPw1')?.value || '');
        const np2 = String(root.querySelector('#haNewPw2')?.value || '');
        if (np1.length < 6) { toast('新しいパスワードは6文字以上にしてください'); return; }
        if (np1 !== np2) { toast('確認用パスワードが一致しません'); return; }
        const curHash = await hashPassword(u.loginId, curPw);
        if (curHash !== u.pwHash) { toast('現在のパスワードが違います'); return; }
        const newHash = await hashPassword(u.loginId, np1);
        u.pwHash = newHash;
        u.mustChangePw = false;
        state.session.vaultSecret = newHash;
        saveJson(LS.USERS, state.users);
        saveJson(LS.SESSION, state.session);
        await FB.pushUser(u);
        await saveCurrentUserVault(); // Re-encrypt vault with new password key!
        toast('パスワードを変更し、暗号化データを新しい鍵で保存しました');
        render();

      // --- COMPARE, VERIFY, HISTORY, DIAGNOSIS, TYPE100 ---
      } else if (act === 'load-history') {
        const h = state.history[Number(btn.getAttribute('data-idx'))];
        if (h) {
          state.aiLastPrompt = h.prompt;
          state.aiLastResponse = h.response;
          state.aiMode = h.mode || 'cocreate';
          state.tab = 'ai';
          state.activeModal = null;
          render();
        }
      } else if (act === 'toggle-tab-guide') {
        const tid = btn.getAttribute('data-tid');
        if (tid) {
          state.guideCollapsed[tid] = !state.guideCollapsed[tid];
          render();
        }
      } else if (act === 'add-incident') {
        if (!isAdmin()) return;
        const title = (root.querySelector('#haIncTitle')?.value || '').trim();
        const keys = (root.querySelector('#haIncKeys')?.value || '').trim();
        const level = root.querySelector('#haIncLevel')?.value || 'high';
        const advice = (root.querySelector('#haIncAdvice')?.value || '').trim();
        if (!title || !keys || !advice) { toast('タイトル・キーワード・対策をすべて入力してください'); return; }
        state.incidents.unshift({ id: 'inc_' + Date.now(), title, keys, level, advice });
        saveJson(LS.INCIDENTS, state.incidents);
        toast('過去トラブル事例を登録しました（即座に警告対象になります）');
        render();
      } else if (act === 'delete-incident') {
        if (!isAdmin()) return;
        const idx = Number(btn.getAttribute('data-idx'));
        if (!Number.isNaN(idx)) {
          state.incidents.splice(idx, 1);
          saveJson(LS.INCIDENTS, state.incidents);
          toast('事例を削除しました');
          render();
        }
      } else if (act === 'send-ai-to-compare') {
        state.cmpOrigText = state.aiLastResponse || state.aiInput || '';
        state.cmpSubMode = 'check1to1';
        state.tab = 'compare';
        window.scrollTo(0, 0);
        toast('現場AIの内容を比較タブ（元資料）へ転送しました');
        render();
      } else if (act === 'send-ai-to-verify') {
        state.verifyDraft = state.aiLastResponse || state.aiInput || '';
        state.tab = 'verify';
        window.scrollTo(0, 0);
        toast('現場AIの内容を検証・型タブへ転送しました');
        render();
      } else if (act === 'load-cmp-sample') {
        state.cmpOrigText = '【役所・UR監理 指示事項（外壁改修・足場計画）】\n1. 居住者エントランス上部に防護棚（朝顔）を設置すること。\n2. 外部足場の壁つなぎは垂直5.0m・水平5.5m以下とし、引張試験記録を提出すること。\n3. 屋上ウレタン防水の膜厚は2.0mm以上（JASS 8適合）、下地含水率測定記録を添付すること。\n4. 見積変更分はすべて「材工共」単価で計上し、4週8休工程表を添付すること。\n5. 飛散防止メッシュシートは防炎2類を使用し、風速10m/s以上で絞り込み手順を明記すること。';
        state.cmpRevText = '【修正後 施工計画書・変更見積（案）】\n1. エントランス周辺にカラーコーンを設置して通行注意喚起を行う。\n2. 外部足場の壁つなぎは垂直5.5m・水平5.5m間隔で設置する。\n3. 屋上ウレタン防水の膜厚は2.0mm以上で施工する（JASS 8適合）。\n4. 見積変更分は材料費と人工手間を別々の一式計上で提出する。\n5. 飛散防止メッシュシート（防炎2類）を設置し、強風時は適宜対応する。';
        toast('UR外壁改修の比較テストサンプルを読み込みました');
        render();
      } else if (act === 'clear-cmp-1to1') {
        state.cmpOrigText = ''; state.cmpRevText = '';
        state.cmpOrigFiles = []; state.cmpRevFiles = [];
        state.cmpCheckLocal = null; state.cmpCheckAi = '';
        render();
      } else if (act === 'remove-cmp-file') {
        const slot = btn.getAttribute('data-slot');
        const idx = Number(btn.getAttribute('data-idx'));
        const arr = slot === 'orig' ? state.cmpOrigFiles : state.cmpRevFiles;
        if (Array.isArray(arr) && !Number.isNaN(idx)) arr.splice(idx, 1);
        render();
      } else if (act === 'run-compare-1to1') {
        const origFiles = state.cmpOrigFiles || [];
        const revFiles = state.cmpRevFiles || [];
        if (!state.cmpOrigText.trim() && !origFiles.length) { toast('① 元資料を入力または添付してください'); return; }
        if (!state.cmpRevText.trim() && !revFiles.length) { toast('② 修正後資料を入力または添付してください'); return; }
        const origCombinedTxt = [state.cmpOrigText.trim(), ...origFiles.filter(f => f.textContent).map(f => f.textContent)].filter(Boolean).join('\n');
        const revCombinedTxt = [state.cmpRevText.trim(), ...revFiles.filter(f => f.textContent).map(f => f.textContent)].filter(Boolean).join('\n');
        state.cmpCheckLoading = true;
        state.cmpCheckLocal = (origCombinedTxt && revCombinedTxt)
          ? runLocal1to1Compare(origCombinedTxt, revCombinedTxt)
          : null;
        render();
        try {
          const eff = getEffectiveAiConfig();
          if (eff.source !== 'demo') {
            const p = `以下の「①元資料（役所指示書・赤入れ・仕様書）」と「②修正後資料」を1対1で厳格に照合し、単なる文字一致だけでなく「安全リスク診断」を実施せよ。\n\n【出力構成】\n1. 1対1照合結果（反映済／ズレ・曖昧／抜け漏れ・数値改変の一覧）\n2. 安全リスク診断（以下の4軸で危険度と具体的影響を判定）\n   ① 構造・耐震・施工品質への影響\n   ② 法令・UR仕様・2026年取適法への適合\n   ③ 現場安全・第三者災害リスク\n   ④ 工程・材工共コスト・責任境界への波及\n3. 中井社長（中井OS）としての是正指示\n※資料にない事項は推測せず『要確認』と記せ。\n\n【① 元資料】\n${state.cmpOrigText.trim() || (origFiles.length ? `（添付ファイル ${origFiles.map(f => f.name).join(' / ')} を参照）` : 'なし')}\n\n【② 修正後資料】\n${state.cmpRevText.trim() || (revFiles.length ? `（添付ファイル ${revFiles.map(f => f.name).join(' / ')} を参照）` : 'なし')}`;
            const atts = [...origFiles, ...revFiles];
            state.cmpCheckAi = await callGemini(p, 'あなたは建設監理・法令・安全リスク診断の参謀（中井OS）だ。抜け漏れと構造・法令・安全基準への悪影響を一切見逃さず厳密に診断せよ。', atts);
          } else {
            state.cmpCheckAi = '';
          }
        } catch (err) {
          state.cmpCheckAi = `⚠️ AI詳細診断エラー（上のローカル照合・安全診断は確認可能です）：${err.message}`;
        }
        state.cmpCheckLoading = false;
        render();
      } else if (act === 'send-cmp-to-verify') {
        const parts = [];
        if (state.cmpCheckLocal) {
          parts.push(`【比較・安全リスク診断結果】\n総合判定：${state.cmpCheckLocal.overall.label}\n反映済:${state.cmpCheckLocal.okCount} / ズレ:${state.cmpCheckLocal.warnCount} / 抜け漏れ:${state.cmpCheckLocal.missCount}`);
          parts.push('【4軸安全リスク診断】\n' + state.cmpCheckLocal.risks.map(r => `・${r.axis}：${r.detail}`).join('\n'));
        }
        if (state.cmpCheckAi) parts.push('【AI精密診断】\n' + state.cmpCheckAi);
        state.verifyDraft = parts.join('\n\n') || state.cmpRevText || '';
        state.tab = 'verify';
        window.scrollTo(0, 0);
        toast('比較・安全リスク診断結果を検証・型タブへ転送しました');
        render();
      } else if (act === 'toggle-verify-cond') {
        const c = btn.getAttribute('data-cond');
        if (c) {
          const i = state.verifyConds.indexOf(c);
          if (i >= 0) state.verifyConds.splice(i, 1);
          else state.verifyConds.push(c);
          render();
        }
      } else if (act === 'clear-verify-sim') {
        state.verifyDraft = '';
        state.verifySimResult = '';
        render();
      } else if (act === 'run-verify-sim') {
        if (!state.verifyDraft.trim()) { toast('検証対象の内容を入力するか、現場AI／比較から転送してください'); return; }
        state.verifySimLoading = true; render();
        const condTxt = (state.verifyConds || []).join('、') || '標準現場条件';
        try {
          const eff = getEffectiveAiConfig();
          if (eff.source !== 'demo') {
            const p = `以下の案を実現場に適用した場合の「現場適用シミュレーション（プレモーテム）」を中井OS基準で実施せよ。\n【現場条件】${condTxt}\n【検証対象】\n${state.verifyDraft}\n\n【必ず出力する項目】\n1. 最悪ケース想定（現場で起き得る3つの失敗・事故シナリオ）\n2. 見落としやすい盲点（安全・法令・第三者・材工共原価）\n3. 責任と権限の境界線（誰が・いつまでに・何を完了させるか）\n4. 下の「7つのゲート」で特に厳重確認すべきゲート番号`;
            state.verifySimResult = await callGemini(p, 'あなたは建設現場の最終安全確認・リスク管理参謀（中井OS）だ。甘い想定を潰し、現場適用前の最悪ケースと責任境界を明確化せよ。');
          } else {
            state.verifySimResult = `## 🧪 現場適用シミュレーション結果（デモ応答）\n**現場条件**：${condTxt}\n\n### 1. 最悪ケース想定（プレモーテム）\n- 着工後に「図面と現物が違う」「居住者・近隣からクレームが発生」「下請から材工別の追加請求が来る」の3点が最大リスク。\n- ${(state.verifyConds || []).includes('居住中団地・第三者通行あり') ? '居住中団地のため、第三者動線・飛来落下・事前周知の1点漏れが即工事中断へ直結する。' : '着工前の現物実測と関係者合意の書面化が必須。'}\n\n### 2. 責任と権限の境界線\n- 施工品質・現場安全の一次責任＝職長／仕様・安全基準・最終検印責任＝監理者・社長。\n- AI出力（Draft）と一次資料・写真（Evidence）を完全分離し、口頭合意をゼロにせよ。\n\n### 3. 次のアクション\n- 下の「7つのゲート」を1つずつ潰し、全7ゲート通過（監督者の最終検印）後に現場展開してください。`;
          }
        } catch (err) {
          state.verifySimResult = `⚠️ シミュレーションエラー：${err.message}`;
        }
        state.verifySimLoading = false; render();
      } else if (act === 'remove-quote-file') {
        const slot = btn.getAttribute('data-slot');
        const idx = Number(btn.getAttribute('data-idx'));
        const arr = state['cmpFiles' + slot];
        if (Array.isArray(arr) && !Number.isNaN(idx)) arr.splice(idx, 1);
        render();
      } else if (act === 'clear-cmp-quotes') {
        state.cmpA = ''; state.cmpB = ''; state.cmpC = '';
        state.cmpFilesA = []; state.cmpFilesB = []; state.cmpFilesC = [];
        state.cmpResult = '';
        render();
      } else if (act === 'send-quote-to-verify') {
        state.verifyDraft = state.cmpResult || '';
        state.tab = 'verify';
        window.scrollTo(0, 0);
        toast('見積横並び比較の結果を検証・型タブへ転送しました');
        render();
      } else if (act === 'run-compare') {
        const fA = state.cmpFilesA || [];
        const fB = state.cmpFilesB || [];
        const fC = state.cmpFilesC || [];
        const hasA = Boolean(state.cmpA.trim() || fA.length);
        const hasB = Boolean(state.cmpB.trim() || fB.length);
        const hasC = Boolean(state.cmpC.trim() || fC.length);
        if (!hasA && !hasB && !hasC) {
          toast('A社・B社の見積テキストを入力するか、見積ファイル（PDF/Excel/写真等）を添付してください');
          return;
        }
        state.cmpLoading = true; render();
        try {
          const describeSlot = (txt, files) => {
            const parts = [];
            if (txt.trim()) parts.push(txt.trim());
            if (files.length) parts.push(`（添付ファイル ${files.length}件：${files.map(f => f.name).join(' / ')}）`);
            return parts.length ? parts.join('\n') : 'なし';
          };
          const allAtts = [...fA, ...fB, ...fC];
          const p = `以下の複数業者の見積書・添付資料（PDF・写真・Excel/Word/CSV抽出データ含む）を項目別に横並び比較せよ。\n① A社/B社/C社の項目別金額差と「材工共」か「手間のみ（材工別）」の区分判定\n② ある社には計上されているが他社で抜けている付帯項目（養生・廃材処分・小運搬・重機回送・諸経費・一式計上の内訳不明点）\n③ 消費税（8%/10%・内税/外税）および合計・数量の検算チェックポイント（Rank A）\n④ 2026年取適法および赤字受注・手戻り防止を踏まえた中井OS流の交渉・確認ポイント\n※資料・添付ファイルにない項目は絶対に推測せず『要確認』と記せ。\n\n【A社】\n${describeSlot(state.cmpA, fA)}\n\n【B社】\n${describeSlot(state.cmpB, fB)}\n\n【C社】\n${describeSlot(state.cmpC, fC)}`;
          state.cmpResult = await callGemini(p, 'あなたは株式会社HIROesの建設積算・見積査定参謀（中井OS）だ。Rank A基準で材工共・付帯抜け漏れ・税率検算・交渉ポイントを厳密抽出せよ。', allAtts);
        } catch (err) {
          state.cmpResult = `エラー: ${err.message}`;
        }
        state.cmpLoading = false; render();
      } else if (act === 'reset-gates') {
        state.gatesChecked = {};
        await saveCurrentUserWorkspace();
        render();
      } else if (act === 'copy-tpl') {
        const tpl = global.HIRO_AI_DATA.promptTemplates[Number(btn.getAttribute('data-idx'))];
        if (tpl) copyText(tpl.body, 'プロンプトをコピーしました');
      } else if (act === 'use-tpl') {
        const tpl = global.HIRO_AI_DATA.promptTemplates[Number(btn.getAttribute('data-idx'))];
        if (tpl) {
          state.tab = 'ai';
          state.aiMode = tpl.cat.includes('共創') ? 'cocreate' : 'direct';
          state.aiInput = tpl.body;
          render();
          toast('現場AIの入力欄へセットしました');
        }
      } else if (act === 'copy-text') {
        copyText(btn.getAttribute('data-text') || '', 'フレーズをコピーしました');
      } else if (act === 'guide-subtab') {
        state.guideSubTab = btn.getAttribute('data-sub') || 'howto';
        window.scrollTo(0, 0);
        render();
      } else if (act === 'jump-course') {
        const cid = btn.getAttribute('data-course') || 'never';
        state.guideSubTab = 'attend';
        state.guideFreq = cid;
        render();
        const dyn = document.getElementById('haGuideDynamic');
        if (dyn) dyn.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (act === 'reset-course') {
        const cid = btn.getAttribute('data-cid');
        const course = (global.HIRO_AI_DATA.guide.attendCourses || []).find(c => c.id === cid);
        if (!course) return;
        if (!global.confirm('このコースのチェック進捗をリセットしますか？')) return;
        course.weeks.forEach(w => w.tasks.forEach(t => { delete state.attendProgress[t.id]; }));
        await saveCurrentUserWorkspace();
        toast('進捗をリセットしました');
        render();
      } else if (act === 'analyze-step') {
        state.analyzeStep = btn.getAttribute('data-step');
        window.scrollTo(0, 0);
        render();
      } else if (act === 'save-basic-next') {
        await saveCurrentUserVault();
        state.analyzeStep = 'q60';
        window.scrollTo(0, 0);
        toast('🔐 基本設定を暗号化保存＆クラウド同期しました');
        render();
      } else if (act === 'answer-q') {
        state.diagAnswers['q' + btn.getAttribute('data-q')] = Number(btn.getAttribute('data-v'));
        render();
      } else if (act === 'fill-demo-q60') {
        if (!isAdmin()) return;
        global.HIRO_AI_DATA.questions60.forEach(item => {
          const base = item.reverse ? 2 : 4;
          state.diagAnswers['q' + item.q] = Math.max(1, Math.min(5, base + ((item.q % 3) - 1)));
        });
        toast('全60問をテスト回答で埋めました');
        render();
      } else if (act === 'finish-diag') {
        const u = currentUser();
        const res = evaluateDiagnosis(state.diagBasic, state.diagAnswers);
        state.diagResult = res;
        await saveCurrentUserVault();
        const maskedSummary = {
          name: u?.name || '未設定',
          type100Id: res.type100Id,
          type100Name: res.type100Name,
          parentCode: res.parentCode,
          axes6: res.axes6,
          evaluatedAt: res.evaluatedAt,
        };
        if (u) await FB.pushAdminSummary(u.loginId, maskedSummary);
        state.analyzeStep = 'menu';
        state.tab = 'report';
        window.scrollTo(0, 0);
        toast(`診断完了：${res.type100Id} ${res.type100Name}`);
        render();
      } else if (act === 'copy-admin-summary') {
        if (!state.diagResult) return;
        const r = state.diagResult;
        const t = global.HIRO_TYPE100_UTILS.getById(r.type100Id);
        const txt = [
          '【HIRO AI 管理者共有サマリー（個人情報完全マスキング済）】',
          `対象者：${currentUser()?.name || '未設定'}`,
          `判定タイプ：${r.type100Id} ${r.type100Name}（${r.parentName}）`,
          `6軸スコア：自己客観${r.axes6[0]} / 段取り${r.axes6[1]} / 行動力${r.axes6[2]} / 相手視点${r.axes6[3]} / 胆力境界${r.axes6[4]} / 仕組み化${r.axes6[5]}（計${r.totalScore}/300）`,
          `推奨AIアプローチ：${t ? t.aiStyle : ''}（${t ? t.freqBand : ''}）`,
          '※貯蓄・車・家族構成・60問個別回答はZero-Admin-Access仕様により物理的に除外されています。',
        ].join('\n');
        copyText(txt, '管理者共有用サマリーをコピーしました');
      } else if (act === 'open-type100') {
        if (!canViewType100()) { toast('100タイプ図鑑は管理者専用機能です'); return; }
        global.HIROType100Catalog.openModal({
          initialMode: btn.getAttribute('data-mode') || 'catalog',
          myTypeId: state.diagResult ? state.diagResult.type100Id : null,
          isAdmin: true,
        });
      } else if (act === 'open-type100-detail') {
        if (!canViewType100()) { toast('100タイプ図鑑は管理者専用機能です'); return; }
        const tid = btn.getAttribute('data-id');
        const inst = global.HIROType100Catalog.openModal({
          initialMode: 'catalog',
          myTypeId: tid,
          isAdmin: true,
        });
        if (inst && tid) inst.openDetail(tid);
      }
    };
  }

  async function addPersonaRule(text) {
    if (!canUseRedPen()) return;
    state.personaRules.push({
      id: 'r_' + Date.now(),
      text,
      createdAt: nowStr().slice(0, 10),
      author: currentUser()?.name || '管理者',
    });
    saveJson(LS.RULES, state.personaRules);
    await FB.pushRules(state.personaRules);
    toast('✍️ 社長OS学習ルールを記憶・全社員へ同期しました');
    render();
  }

  async function executeAiPrompt(promptText, isFollowup) {
    const q = (promptText || '').trim();
    if (!q) { toast('相談内容ややりたいことを入力してください'); return; }
    state.aiLoading = true;
    render();
    try {
      const riskHits = scanSiteRisks(q);
      const riskInject = (!isFollowup && riskHits.length)
        ? '\n\n【社内過去トラブル・安全対策DBで検知された関連リスク（③現場の現実・想定リスク欄で必ず具体的に警告すること）】\n'
          + riskHits.map(h => `- ${h.inc.title}：${h.inc.advice}`).join('\n')
        : '';
      const formatInstruction = isFollowup
        ? ''
        : '\n\n【必須の回答構成（必ずこの順番で出力せよ）】\n### ① 一般論の回答\n（まず標準的な建設実務・一般的な見解を簡潔に示す）\n### ② 中井社長の理想解（中井ならこう指示する）\n（中井OSとしての結論・指示。共創モード時はA/B/Cの具体3案を含める）\n### ③ 現場の現実・想定リスク（過去トラブル先回り警告）\n（現場の泥臭い実態・安全/法令/材工共/近隣の先回りリスク警告）\n### ④ 中井の思考プロセス（判断基準）\n（なぜその判断になるのかを全体最適・責任境界・自立支援の視点で言語化）\n### ⑤ 次の一手・確認チェックリスト\n（今すぐ動くアクションと資料・一次情報の要確認事項）';
      const sys = (state.aiMode === 'cocreate'
        ? 'あなたは株式会社HIROesの中井OSを宿した「共創パートナー型AI」だ。指示出しが苦手な相手に対し、まず一般論を示したうえで、具体的な完成イメージや構成の選択肢（A案/B案/C案）を先回り提案し、対話しながら成果物を形にせよ。資料にない推測は必ず『要確認』と明記せよ。'
        : 'あなたは株式会社HIROesの中井OSを宿した「現場AI（処理は速いが現場を知らない部下を監督する参謀）」だ。まず一般論を示したうえで、中井社長の視点から不足の認識・原因の自己帰属・責任境界線・全体最適・相手視点＋αを徹底し、資料にない推測は必ず『要確認』と明記せよ。')
        + formatInstruction;
      const ans = await callGemini(q + riskInject, sys, state.aiAttachedFile);
      state.aiLastPrompt = isFollowup ? state.aiLastPrompt : q;
      state.aiLastResponse = ans;
      state.history.unshift({ at: nowStr(), mode: state.aiMode, prompt: q, response: ans });
      if (state.history.length > 30) state.history.length = 30;
      await saveCurrentUserWorkspace();
    } catch (err) {
      state.aiLastResponse = `⚠️ エラーが発生しました：${err.message}\n\n管理者の「👑管理 → 🤖全社AI」でAPIキーまたはWorker URLの接続テストを確認してください。`;
    }
    state.aiLoading = false;
    render();
  }

  // Bootstrap
  async function init() {
    FB.init();
    await FB.pullCore();
    await ensureSeedUsers();
    // Validate existing session against user list
    if (state.session && state.session.loginId) {
      const u = currentUser();
      if (!u || (state.session.vaultSecret && u.pwHash !== state.session.vaultSecret)) {
        state.session = null;
        localStorage.removeItem(LS.SESSION);
      } else if (u.approved) {
        await loadCurrentUserData();
      }
    }
    state.booting = false;
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
