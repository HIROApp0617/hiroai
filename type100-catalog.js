/**
 * HIRO AI - 全100タイプ図鑑＆10×10マトリクスUI コンポーネント
 * 使い方（既存HIRO AIへの組込）:
 *   1) <link rel="stylesheet" href="type100-catalog.css">
 *   2) <script src="type100-data.js"></script>
 *   3) <script src="type100-catalog.js"></script>
 *   起動: HIROType100Catalog.openModal({ myTypeId: 'T-001', isAdmin: true })
 *   埋込: HIROType100Catalog.mount('#targetDiv', { myTypeId: 'T-001', isAdmin: true })
 */
(function (global) {
  'use strict';

  const LS_FAV_KEY = 'hiro_ai_type100_favs_v1';
  const LS_NOTE_KEY = 'hiro_ai_type100_notes_v1';
  const LS_MYTYPE_KEY = 'hiro_ai_type100_mytype_v1';

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg) {
    const old = document.querySelector('.hiro-t100-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'hiro-t100-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => { if (el.parentNode) el.remove(); }, 2200);
  }

  function buildRadarSVG(axes6) {
    const size = 210;
    const cx = 105;
    const cy = 105;
    const maxR = 74;
    const labels = ['自己客観', '段取り', '行動力', '相手視点', '胆力境界', '仕組み化'];

    function pt(i, ratio) {
      const ang = (Math.PI * 2 * i) / 6 - Math.PI / 2;
      return [cx + Math.cos(ang) * maxR * ratio, cy + Math.sin(ang) * maxR * ratio];
    }

    let gridSvg = '';
    [0.25, 0.5, 0.75, 1.0].forEach(r => {
      const pts = labels.map((_, i) => pt(i, r).map(n => n.toFixed(1)).join(',')).join(' ');
      gridSvg += `<polygon points="${pts}" fill="none" stroke="#CBD5E1" stroke-width="1"/>`;
    });

    let axisSvg = '';
    labels.forEach((lbl, i) => {
      const [x2, y2] = pt(i, 1);
      const [lx, ly] = pt(i, 1.24);
      axisSvg += `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#CBD5E1" stroke-width="1"/>`;
      axisSvg += `<text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#142136">${lbl}</text>`;
    });

    const dataPts = axes6.map((v, i) => {
      const ratio = Math.max(0.15, Math.min(1, Number(v) / 50));
      return pt(i, ratio).map(n => n.toFixed(1)).join(',');
    }).join(' ');

    const dots = axes6.map((v, i) => {
      const ratio = Math.max(0.15, Math.min(1, Number(v) / 50));
      const [x, y] = pt(i, ratio);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#C8A24A" stroke="#0B1E3B" stroke-width="1.5"/>`;
    }).join('');

    return `
      <svg viewBox="0 0 ${size} ${size}" width="100%" style="max-width:220px;display:block;margin:0 auto;">
        ${gridSvg}
        ${axisSvg}
        <polygon points="${dataPts}" fill="rgba(200,162,74,0.28)" stroke="#0B1E3B" stroke-width="2.2"/>
        ${dots}
      </svg>
    `;
  }

  function styleBadgeClass(aiStyle) {
    if (aiStyle.indexOf('共創') >= 0) return 'style-cocreate';
    if (aiStyle.indexOf('監督') >= 0) return 'style-direct';
    return 'style-hybrid';
  }

  function riskLabel(risk) {
    if (risk === 'high') return '🚨 罠警戒：高';
    if (risk === 'medium') return '⚠️ 罠警戒：中';
    return '✅ 安定運用';
  }

  function exportCSV(types) {
    const headers = [
      'タイプID', '親×サブコード', 'タイプ名', '親アーキタイプ', '実務サブ特性',
      'キャッチコピー', '推奨AIアプローチ', '推奨利用頻度', '必須信用度ゲート', '罠警戒度',
      'AI活用の落とし穴', 'コーチングの罠', '中井式育成処方箋', '最初の一言プロンプト', '相性パートナー',
      '軸1_自己客観', '軸2_段取り', '軸3_行動力', '軸4_相手視点', '軸5_胆力境界', '軸6_仕組み化'
    ];
    const rows = [headers];
    types.forEach(t => {
      rows.push([
        t.id, t.code, t.name, t.parentName, t.subName,
        t.tagline, t.aiStyle, t.freqBand, t.trustGate, t.riskLevel,
        t.aiTrap, t.coachingTrap, t.coachingPrescription, t.firstPrompt, t.bestPartner,
        ...t.axes6
      ]);
    });
    const csv = '\uFEFF' + rows.map(r => r.map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'HIRO_AI_100タイプ図鑑マスター.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('全100タイプCSV（Excel対応）を出力しました');
  }

  class CatalogInstance {
    constructor(container, options) {
      this.container = container;
      this.options = options || {};
      this.data = global.HIRO_TYPE100_DATA;
      if (!this.data) {
        container.innerHTML = '<div style="padding:20px;color:#B91C1C;font-weight:700;">エラー: type100-data.js が読み込まれていません。</div>';
        return;
      }
      this.state = {
        mode: this.options.initialMode || 'catalog', // 'catalog' | 'matrix' | 'compare'
        heatmap: 'risk', // 'risk' | 'style' | 'freq'
        search: '',
        parentFilter: 'ALL',
        styleFilter: 'ALL',
        freqFilter: 'ALL',
        riskFilter: 'ALL',
        favOnly: false,
        favs: loadJson(LS_FAV_KEY, []),
        notes: loadJson(LS_NOTE_KEY, {}),
        compareIds: [],
        myTypeId: this.options.myTypeId || loadJson(LS_MYTYPE_KEY, null),
        activeModalId: null,
      };
      this.render();
    }

    setMyType(typeId) {
      this.state.myTypeId = typeId;
      saveJson(LS_MYTYPE_KEY, typeId);
      this.render();
    }

    getFilteredTypes() {
      const q = this.state.search.trim().toLowerCase();
      return this.data.types.filter(t => {
        if (this.state.parentFilter !== 'ALL' && t.parentCode !== this.state.parentFilter) return false;
        if (this.state.styleFilter !== 'ALL' && t.aiStyle !== this.state.styleFilter) return false;
        if (this.state.freqFilter !== 'ALL' && t.freqBand !== this.state.freqFilter) return false;
        if (this.state.riskFilter !== 'ALL' && t.riskLevel !== this.state.riskFilter) return false;
        if (this.state.favOnly && !this.state.favs.includes(t.id)) return false;
        if (q) {
          const hay = [
            t.id, t.code, t.name, t.parentName, t.subName, t.tagline,
            t.summary, t.scene, t.aiTrap, t.coachingTrap, t.coachingPrescription, t.trustGate
          ].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    toggleFav(id) {
      const i = this.state.favs.indexOf(id);
      if (i >= 0) this.state.favs.splice(i, 1);
      else this.state.favs.push(id);
      saveJson(LS_FAV_KEY, this.state.favs);
      this.render();
    }

    toggleCompare(id) {
      const i = this.state.compareIds.indexOf(id);
      if (i >= 0) {
        this.state.compareIds.splice(i, 1);
      } else {
        if (this.state.compareIds.length >= 3) {
          showToast('比較は最大3タイプまで選択できます');
          return;
        }
        this.state.compareIds.push(id);
        showToast(`${id} を比較リストに追加（${this.state.compareIds.length}/3）`);
      }
      this.render();
    }

    openDetail(id) {
      this.state.activeModalId = id;
      this.renderModal();
    }

    closeDetail() {
      this.state.activeModalId = null;
      const existing = document.querySelector('.hiro-t100-modal-backdrop');
      if (existing) existing.remove();
    }

    render() {
      const filtered = this.getFilteredTypes();
      const myType = this.state.myTypeId ? this.data.types.find(t => t.id === this.state.myTypeId) : null;
      const closeBtnHtml = this.options.onCloseShell
        ? `<button type="button" class="hiro-t100-btn hiro-t100-btn-gold" data-act="close-shell">✕ アプリへ戻る</button>`
        : '';

      this.container.innerHTML = `
        <div class="hiro-t100-root">
          <div class="hiro-t100-topbar">
            <div class="hiro-t100-topbar-inner">
              <div class="hiro-t100-title-wrap">
                <div class="hiro-t100-emblem">100</div>
                <div>
                  <h2 class="hiro-t100-title">HIRO AI｜100タイプ図鑑＆マトリクス</h2>
                  <p class="hiro-t100-subtitle">親10アーキタイプ × 実務サブ10特性（T-001〜T-100）｜特徴・AIの罠・中井式コーチング辞典</p>
                </div>
              </div>
              <div class="hiro-t100-top-actions">
                <button type="button" class="hiro-t100-btn hiro-t100-btn-ghost" data-act="export-csv">📊 CSV出力</button>
                ${closeBtnHtml}
              </div>
            </div>
          </div>

          <div class="hiro-t100-body">
            ${myType ? `
              <div class="hiro-t100-mybanner">
                <div>
                  <span class="hiro-t100-mybanner-badge">あなたの診断該当</span>
                  <strong>${esc(myType.id)} ${esc(myType.name)}</strong>
                  <span style="font-size:12px;color:#5A6B82;margin-left:6px;">（${esc(myType.code)}｜推奨：${esc(myType.aiStyle)}）</span>
                </div>
                <button type="button" class="hiro-t100-btn hiro-t100-btn-navy" data-act="open-detail" data-id="${esc(myType.id)}">詳細・処方箋を見る</button>
              </div>
            ` : ''}

            <div class="hiro-t100-tabs">
              <button type="button" class="hiro-t100-tab ${this.state.mode === 'catalog' ? 'active' : ''}" data-act="mode" data-mode="catalog">📖 図鑑一覧</button>
              <button type="button" class="hiro-t100-tab ${this.state.mode === 'matrix' ? 'active' : ''}" data-act="mode" data-mode="matrix">🧩 10×10マトリクス</button>
              <button type="button" class="hiro-t100-tab ${this.state.mode === 'compare' ? 'active' : ''}" data-act="mode" data-mode="compare">⚖️ 比較 (${this.state.compareIds.length}/3)</button>
            </div>

            ${this.state.mode === 'catalog' ? this.renderCatalogView(filtered) : ''}
            ${this.state.mode === 'matrix' ? this.renderMatrixView() : ''}
            ${this.state.mode === 'compare' ? this.renderCompareView() : ''}
          </div>
        </div>
      `;

      this.bindEvents();
      if (this.state.activeModalId) this.renderModal();
    }

    renderCatalogView(filtered) {
      const parentOpts = this.data.parents.map(p =>
        `<option value="${esc(p.code)}" ${this.state.parentFilter === p.code ? 'selected' : ''}>${esc(p.code)} ${esc(p.short)}</option>`
      ).join('');

      const cards = filtered.length
        ? filtered.map(t => {
            const isFav = this.state.favs.includes(t.id);
            const isCmp = this.state.compareIds.includes(t.id);
            const isMine = this.state.myTypeId === t.id;
            return `
              <div class="hiro-t100-card ${isMine ? 'is-mine' : ''}" data-act="open-detail" data-id="${esc(t.id)}">
                <div class="hiro-t100-card-top">
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span class="hiro-t100-id">${esc(t.id)}</span>
                    ${isMine ? '<span style="font-size:10.5px;font-weight:800;color:#B45309;">★あなた</span>' : ''}
                  </div>
                  <span class="hiro-t100-parent-pill" style="color:${esc(t.parentColor)};">${esc(t.parentShort)} × ${esc(t.subShort)}</span>
                </div>
                <h3 class="hiro-t100-card-name">${esc(t.name)}</h3>
                <p class="hiro-t100-card-tag">${esc(t.tagline)}</p>
                <div class="hiro-t100-badges">
                  <span class="hiro-t100-badge ${styleBadgeClass(t.aiStyle)}">${esc(t.aiStyle)}</span>
                  <span class="hiro-t100-badge">頻度：${esc(t.freqBand)}</span>
                  <span class="hiro-t100-badge risk-${esc(t.riskLevel)}">${riskLabel(t.riskLevel)}</span>
                </div>
                <div class="hiro-t100-trap-preview">${esc(t.aiTrap)}</div>
                <div class="hiro-t100-card-foot">
                  <span style="color:#5A6B82;font-weight:700;">検証：${esc(t.trustGate)}</span>
                  <div style="display:flex;gap:5px;">
                    <button type="button" class="hiro-t100-mini-btn ${isFav ? 'active' : ''}" data-act="fav" data-id="${esc(t.id)}">${isFav ? '★' : '☆'}</button>
                    <button type="button" class="hiro-t100-mini-btn ${isCmp ? 'active' : ''}" data-act="cmp" data-id="${esc(t.id)}">${isCmp ? '比較中' : '＋比較'}</button>
                  </div>
                </div>
              </div>
            `;
          }).join('')
        : `<div class="hiro-t100-compare-empty">条件に一致するタイプがありません。検索条件をリセットしてください。</div>`;

      return `
        <div class="hiro-t100-filters">
          <div class="hiro-t100-search-row">
            <input type="search" class="hiro-t100-search" id="htSearchInput" placeholder="タイプ名・T-001・積算・抱え込み・建前 などで検索..." value="${esc(this.state.search)}">
            <button type="button" class="hiro-t100-btn" data-act="reset-filters">リセット</button>
          </div>
          <div class="hiro-t100-filter-grid">
            <select class="hiro-t100-select" data-filter="parentFilter">
              <option value="ALL">親アーキタイプ：すべて (10)</option>
              ${parentOpts}
            </select>
            <select class="hiro-t100-select" data-filter="styleFilter">
              <option value="ALL">AIアプローチ：すべて</option>
              <option value="監督指示型" ${this.state.styleFilter === '監督指示型' ? 'selected' : ''}>監督指示型</option>
              <option value="共創パートナー型" ${this.state.styleFilter === '共創パートナー型' ? 'selected' : ''}>共創パートナー型</option>
              <option value="両輪ハイブリッド型" ${this.state.styleFilter === '両輪ハイブリッド型' ? 'selected' : ''}>両輪ハイブリッド型</option>
            </select>
            <select class="hiro-t100-select" data-filter="freqFilter">
              <option value="ALL">利用頻度：すべて</option>
              <option value="ほぼ毎日" ${this.state.freqFilter === 'ほぼ毎日' ? 'selected' : ''}>ほぼ毎日</option>
              <option value="週に数回" ${this.state.freqFilter === '週に数回' ? 'selected' : ''}>週に数回</option>
              <option value="月に数回" ${this.state.freqFilter === '月に数回' ? 'selected' : ''}>月に数回</option>
            </select>
            <select class="hiro-t100-select" data-filter="riskFilter">
              <option value="ALL">罠警戒度：すべて</option>
              <option value="high" ${this.state.riskFilter === 'high' ? 'selected' : ''}>🚨 高警戒（要注意）</option>
              <option value="medium" ${this.state.riskFilter === 'medium' ? 'selected' : ''}>⚠️ 中警戒</option>
              <option value="low" ${this.state.riskFilter === 'low' ? 'selected' : ''}>✅ 安定運用</option>
            </select>
          </div>
          <div class="hiro-t100-filter-meta">
            <div>表示中：<strong>${filtered.length}</strong> / 100タイプ</div>
            <div class="hiro-t100-chip-row">
              <button type="button" class="hiro-t100-chip ${this.state.favOnly ? 'active' : ''}" data-act="toggle-favonly">★ お気に入りのみ (${this.state.favs.length})</button>
            </div>
          </div>
        </div>
        <div class="hiro-t100-grid">${cards}</div>
      `;
    }

    renderMatrixView() {
      const hm = this.state.heatmap;
      const headCols = this.data.subs.map(s =>
        `<th><div>${esc(s.code)}</div><div style="font-size:10.5px;color:#E2BE68;margin-top:2px;">${esc(s.short)}</div></th>`
      ).join('');

      const bodyRows = this.data.parents.map(p => {
        const cells = this.data.subs.map(s => {
          const t = this.data.types.find(x => x.parentCode === p.code && x.subCode === s.code);
          const isMine = this.state.myTypeId === t.id;
          let hmCls = '';
          if (hm === 'risk') hmCls = `hm-risk-${t.riskLevel}`;
          else if (hm === 'style') hmCls = t.aiStyle.indexOf('共創') >= 0 ? 'hm-style-cocreate' : t.aiStyle.indexOf('監督') >= 0 ? 'hm-style-direct' : 'hm-style-hybrid';
          else if (hm === 'freq') hmCls = t.freqBand === 'ほぼ毎日' ? 'hm-freq-daily' : t.freqBand === '週に数回' ? 'hm-freq-weekly' : 'hm-freq-monthly';

          return `
            <td class="hiro-t100-cell ${hmCls} ${isMine ? 'is-mine' : ''}" data-act="open-detail" data-id="${esc(t.id)}" title="${esc(t.id)} ${esc(t.name)}">
              <div class="hiro-t100-cell-id">
                <span>${esc(t.id)}${isMine ? ' ★' : ''}</span>
                <span class="hiro-t100-dot ${esc(t.riskLevel)}"></span>
              </div>
              <div class="hiro-t100-cell-name">${esc(t.name)}</div>
            </td>
          `;
        }).join('');

        return `
          <tr>
            <th class="rowhead">
              <div style="font-size:10px;color:${esc(p.color)};">${esc(p.code)}</div>
              <div style="font-size:12px;">${esc(p.short)}</div>
            </th>
            ${cells}
          </tr>
        `;
      }).join('');

      const legend = hm === 'risk'
        ? '<span>🔴 赤系：罠警戒高（盲信・抱え込み・建前）</span><span>🟡 黄系：中警戒</span><span>🟢 緑系：安定運用</span>'
        : hm === 'style'
        ? '<span>🟢 緑系：共創パートナー型</span><span>🔵 青系：監督指示型</span><span>🟡 金系：両輪ハイブリッド型</span>'
        : '<span>🔵 青系：ほぼ毎日</span><span>🟡 黄系：週に数回</span><span>🟣 紫系：月に数回</span>';

      return `
        <div class="hiro-t100-matrix-bar">
          <div style="font-size:12px;font-weight:700;color:#142136;">各マスをタップすると詳細・罠・コピペ用プロンプトが開きます（横スクロール対応）</div>
          <div class="hiro-t100-chip-row">
            <button type="button" class="hiro-t100-chip ${hm === 'risk' ? 'active' : ''}" data-act="heatmap" data-hm="risk">警戒度ヒートマップ</button>
            <button type="button" class="hiro-t100-chip ${hm === 'style' ? 'active' : ''}" data-act="heatmap" data-hm="style">AIアプローチ別</button>
            <button type="button" class="hiro-t100-chip ${hm === 'freq' ? 'active' : ''}" data-act="heatmap" data-hm="freq">利用頻度別</button>
          </div>
          <div style="width:100%;display:flex;flex-wrap:wrap;gap:12px;font-size:11.5px;color:#5A6B82;">${legend}</div>
        </div>
        <div class="hiro-t100-matrix-scroll">
          <table class="hiro-t100-matrix-table">
            <thead>
              <tr>
                <th class="corner">親 ＼ サブ</th>
                ${headCols}
              </tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
      `;
    }

    renderCompareView() {
      if (!this.state.compareIds.length) {
        return `
          <div class="hiro-t100-compare-empty">
            <div style="font-size:28px;margin-bottom:8px;">⚖️</div>
            <p style="font-weight:800;color:#0B1E3B;margin:0 0 6px;">まだ比較するタイプが選ばれていません</p>
            <p style="font-size:12.5px;margin:0 0 12px;">「図鑑一覧」の「＋比較」ボタンから最大3タイプを選ぶと、特徴・罠・育成処方箋を横並びで比較できます（現場バディ編成に最適）。</p>
            <button type="button" class="hiro-t100-btn hiro-t100-btn-navy" data-act="mode" data-mode="catalog">図鑑一覧へ戻る</button>
          </div>
        `;
      }
      const cols = this.state.compareIds.map(id => {
        const t = this.data.types.find(x => x.id === id);
        if (!t) return '';
        return `
          <div class="hiro-t100-compare-col">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span class="hiro-t100-id">${esc(t.id)}</span>
              <button type="button" class="hiro-t100-mini-btn" data-act="cmp" data-id="${esc(t.id)}">✕ 外す</button>
            </div>
            <h3 style="margin:0 0 6px;font-size:16px;color:#0B1E3B;">${esc(t.name)}</h3>
            <div class="hiro-t100-badges" style="margin-bottom:10px;">
              <span class="hiro-t100-badge ${styleBadgeClass(t.aiStyle)}">${esc(t.aiStyle)}</span>
              <span class="hiro-t100-badge">頻度：${esc(t.freqBand)}</span>
              <span class="hiro-t100-badge risk-${esc(t.riskLevel)}">${riskLabel(t.riskLevel)}</span>
            </div>
            ${buildRadarSVG(t.axes6)}
            <div class="hiro-t100-section" style="margin-top:10px;">
              <h4>🎯 武器・実務領域</h4>
              <p>${esc(t.scene)}</p>
              <ul>${t.strengths.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
            </div>
            <div class="hiro-t100-section hiro-t100-box-danger">
              <h4>⚠️ AI活用の罠</h4>
              <p>${esc(t.aiTrap)}</p>
            </div>
            <div class="hiro-t100-section hiro-t100-box-warn">
              <h4>🚨 コーチングの罠</h4>
              <p>${esc(t.coachingTrap)}</p>
            </div>
            <div class="hiro-t100-section hiro-t100-box-ok">
              <h4>✅ 中井式・声かけ処方箋</h4>
              <p>${esc(t.coachingPrescription)}</p>
            </div>
            <button type="button" class="hiro-t100-btn hiro-t100-btn-navy" style="width:100%;justify-content:center;" data-act="open-detail" data-id="${esc(t.id)}">詳細・プロンプトを見る</button>
          </div>
        `;
      }).join('');
      return `
        <div style="display:flex;justify-content:flex-end;margin-bottom:10px;">
          <button type="button" class="hiro-t100-btn" data-act="clear-compare">比較をすべてクリア</button>
        </div>
        <div class="hiro-t100-compare-grid">${cols}</div>
      `;
    }

    renderModal() {
      const existing = document.querySelector('.hiro-t100-modal-backdrop');
      if (existing) existing.remove();
      const t = this.data.types.find(x => x.id === this.state.activeModalId);
      if (!t) return;

      const isFav = this.state.favs.includes(t.id);
      const isCmp = this.state.compareIds.includes(t.id);
      const isMine = this.state.myTypeId === t.id;
      const savedNote = this.state.notes[t.id] || '';
      const axisBars = this.data.axisLabels.map((lbl, i) => `
        <div class="hiro-t100-axis-bar-row">
          <div class="hiro-t100-axis-bar-lbl"><span>${esc(lbl)}</span><span>${t.axes6[i]} / 50</span></div>
          <div class="hiro-t100-axis-track"><div class="hiro-t100-axis-fill" style="width:${Math.round((t.axes6[i] / 50) * 100)}%;"></div></div>
        </div>
      `).join('');

      const backdrop = document.createElement('div');
      backdrop.className = 'hiro-t100-modal-backdrop';
      backdrop.innerHTML = `
        <div class="hiro-t100-modal" role="dialog" aria-modal="true">
          <div class="hiro-t100-modal-head">
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
                <span class="hiro-t100-id" style="background:rgba(200,162,74,0.22);border:1px solid #C8A24A;">${esc(t.id)}</span>
                <span style="font-size:12px;color:#E2BE68;font-weight:700;">${esc(t.code)}（${esc(t.parentName)}）</span>
              </div>
              <h3 style="margin:0;font-size:19px;font-weight:800;">${esc(t.name)}</h3>
              <div style="font-size:12px;color:#CBD5E1;margin-top:3px;">${esc(t.tagline)}</div>
            </div>
            <button type="button" class="hiro-t100-btn hiro-t100-btn-ghost" data-modal-act="close" style="padding:6px 10px;">✕</button>
          </div>

          <div class="hiro-t100-modal-body">
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
              <span class="hiro-t100-badge ${styleBadgeClass(t.aiStyle)}">推奨：${esc(t.aiStyle)}</span>
              <span class="hiro-t100-badge">頻度：${esc(t.freqBand)}</span>
              <span class="hiro-t100-badge">必須ゲート：${esc(t.trustGate)}</span>
              <span class="hiro-t100-badge risk-${esc(t.riskLevel)}">${riskLabel(t.riskLevel)}</span>
            </div>

            <div class="hiro-t100-section">
              <h4>📊 6軸プロファイル目安（中井OS 300点基準）</h4>
              <div class="hiro-t100-radar-wrap">
                <div>${buildRadarSVG(t.axes6)}</div>
                <div>${axisBars}</div>
              </div>
            </div>

            <div class="hiro-t100-section">
              <h4>🧭 特徴・現場での強みと「認識すべき不足」</h4>
              <p>${esc(t.summary)}</p>
              <p style="font-weight:700;color:#0B1E3B;margin-top:8px;">■ 主な実務シーン：${esc(t.scene)}</p>
              <ul>${t.strengths.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
              <p style="margin-top:8px;padding:8px 10px;background:#F1F5F9;border-radius:8px;"><strong>【認識すべき不足】</strong>${esc(t.shortage)}</p>
            </div>

            <div class="hiro-t100-section hiro-t100-box-danger">
              <h4>⚠️ AI活用の落とし穴（本人が陥る罠）</h4>
              <p>${esc(t.aiTrap)}</p>
            </div>

            <div class="hiro-t100-section hiro-t100-box-warn">
              <h4>🚨 コーチングの罠（管理者・指導者のNG対応）</h4>
              <p>${esc(t.coachingTrap)}</p>
            </div>

            <div class="hiro-t100-section hiro-t100-box-ok">
              <h4>✅ 中井式・育成声かけ＆AI活用処方箋</h4>
              <p>${esc(t.coachingPrescription)}</p>
              <div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
                <span style="font-size:12px;font-weight:800;">🤝 相性補完バディ：${esc(t.bestPartner)}</span>
                <button type="button" class="hiro-t100-mini-btn" data-modal-act="jump-partner" data-id="${esc(t.bestPartnerId)}">相性タイプを見る →</button>
              </div>
            </div>

            <div class="hiro-t100-section">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                <h4 style="margin:0;">📋 このタイプに最初に渡すコピペ用プロンプト</h4>
                <button type="button" class="hiro-t100-btn hiro-t100-btn-gold" data-modal-act="copy-prompt" style="padding:6px 11px;font-size:12px;">コピー</button>
              </div>
              <div class="hiro-t100-prompt-box">${esc(t.firstPrompt)}</div>
            </div>

            <div class="hiro-t100-section">
              <h4>📝 管理者・本人メモ（この端末に自動保存）</h4>
              <textarea class="hiro-t100-note-area" id="htModalNote" placeholder="例：〇〇さんがこの傾向。朝礼前にリスク3点出しを定着させる...">${esc(savedNote)}</textarea>
            </div>
          </div>

          <div class="hiro-t100-modal-foot">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="hiro-t100-btn ${isMine ? 'hiro-t100-btn-gold' : ''}" data-modal-act="set-mine">${isMine ? '★ 自分のタイプ' : '自分のタイプに設定'}</button>
              <button type="button" class="hiro-t100-btn" data-modal-act="fav">${isFav ? '★ 保存済' : '☆ お気に入り'}</button>
              <button type="button" class="hiro-t100-btn" data-modal-act="cmp">${isCmp ? '⚖️ 比較中' : '＋比較'}</button>
            </div>
            <button type="button" class="hiro-t100-btn hiro-t100-btn-navy" data-modal-act="close" style="min-width:96px;justify-content:center;">閉じる</button>
          </div>
        </div>
      `;

      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) { this.closeDetail(); return; }
        const btn = e.target.closest('[data-modal-act]');
        if (!btn) return;
        const act = btn.getAttribute('data-modal-act');
        if (act === 'close') this.closeDetail();
        else if (act === 'copy-prompt') {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(t.firstPrompt).then(() => showToast('プロンプトをコピーしました！'));
          } else {
            const ta = document.createElement('textarea');
            ta.value = t.firstPrompt;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            showToast('プロンプトをコピーしました！');
          }
        } else if (act === 'fav') {
          this.toggleFav(t.id);
          this.renderModal();
        } else if (act === 'cmp') {
          this.toggleCompare(t.id);
          this.renderModal();
        } else if (act === 'set-mine') {
          this.setMyType(t.id);
          showToast(`${t.id} ${t.name} をあなたのタイプに設定しました`);
          this.renderModal();
        } else if (act === 'jump-partner') {
          const pid = btn.getAttribute('data-id');
          this.openDetail(pid);
        }
      });

      const noteEl = backdrop.querySelector('#htModalNote');
      if (noteEl) {
        noteEl.addEventListener('input', () => {
          this.state.notes[t.id] = noteEl.value;
          saveJson(LS_NOTE_KEY, this.state.notes);
        });
      }

      document.body.appendChild(backdrop);
    }

    bindEvents() {
      const searchInput = this.container.querySelector('#htSearchInput');
      if (searchInput) {
        searchInput.addEventListener('input', e => {
          this.state.search = e.target.value;
          const pos = e.target.selectionStart;
          this.render();
          const next = this.container.querySelector('#htSearchInput');
          if (next) {
            next.focus();
            try { next.setSelectionRange(pos, pos); } catch (_) {}
          }
        });
      }

      this.container.querySelectorAll('[data-filter]').forEach(sel => {
        sel.addEventListener('change', e => {
          this.state[sel.getAttribute('data-filter')] = e.target.value;
          this.render();
        });
      });

      this.container.onclick = e => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.getAttribute('data-act');
        if (act === 'fav') {
          e.stopPropagation();
          this.toggleFav(btn.getAttribute('data-id'));
        } else if (act === 'cmp') {
          e.stopPropagation();
          this.toggleCompare(btn.getAttribute('data-id'));
        } else if (act === 'open-detail') {
          this.openDetail(btn.getAttribute('data-id'));
        } else if (act === 'mode') {
          this.state.mode = btn.getAttribute('data-mode');
          this.render();
        } else if (act === 'heatmap') {
          this.state.heatmap = btn.getAttribute('data-hm');
          this.render();
        } else if (act === 'toggle-favonly') {
          this.state.favOnly = !this.state.favOnly;
          this.render();
        } else if (act === 'reset-filters') {
          this.state.search = '';
          this.state.parentFilter = 'ALL';
          this.state.styleFilter = 'ALL';
          this.state.freqFilter = 'ALL';
          this.state.riskFilter = 'ALL';
          this.state.favOnly = false;
          this.render();
        } else if (act === 'clear-compare') {
          this.state.compareIds = [];
          this.render();
        } else if (act === 'export-csv') {
          exportCSV(this.data.types);
        } else if (act === 'close-shell' && typeof this.options.onCloseShell === 'function') {
          this.options.onCloseShell();
        }
      };
    }
  }

  let activeShellEl = null;

  global.HIROType100Catalog = {
    mount: function (selectorOrEl, options) {
      const el = typeof selectorOrEl === 'string' ? document.querySelector(selectorOrEl) : selectorOrEl;
      if (!el) throw new Error('HIROType100Catalog.mount: 対象要素が見つかりません');
      return new CatalogInstance(el, options);
    },
    openModal: function (options) {
      if (activeShellEl) activeShellEl.remove();
      activeShellEl = document.createElement('div');
      activeShellEl.className = 'hiro-t100-shell-overlay';
      document.body.appendChild(activeShellEl);
      const opts = Object.assign({}, options, {
        onCloseShell: function () {
          if (activeShellEl) {
            activeShellEl.remove();
            activeShellEl = null;
          }
        },
      });
      return new CatalogInstance(activeShellEl, opts);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
