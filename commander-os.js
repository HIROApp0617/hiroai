/**
 * HIRO AI v4.0 - 第三軸：指揮官検証・7ゲート検印・失敗挽回型化・導入3週間・ROI診断エンジン
 * -------------------------------------------------------------------------
 * すべてユーザーの暗号化Vault（AES-256-GCM / Zero-Admin-Access）内へ自動保存され、
 * PC・スマホ・タブレット間でFirebase経由で安全に引き継がれます。
 */
window.HiroCommanderOS = (() => {
  const DEFAULT_ASSETS = [
    {
      id: 'preset-1',
      cat: '積算・見積査定',
      title: '【黄金型】3社見積 横並び比較＆付帯工事抜け炙り出し',
      prompt: '添付した複数業者の見積内訳書を項目別に横並び比較せよ。\n1. 本体単価だけでなく「A社には計上されているがB社・C社で抜けている付帯項目（養生・廃材処分・小運搬・重機回送・諸経費・産廃マニフェスト等）」を漏れなく抽出せよ。\n2. 別途工事となっている項目を加算した実質総額とリスク論点を整理せよ。\n3. 資料にない数値は推測せず「記載なし・要確認」とし、発注前の価格・条件交渉ポイントを3点挙げよ。'
    },
    {
      id: 'preset-2',
      cat: '図面照合・設計照査',
      title: '【黄金型】特記仕様書×図面 矛盾抽出＆戦略的質疑書ドラフト',
      prompt: '添付の特記仕様書・平面詳細図・仕上表を横断照合し、材料・工法・寸法の表記矛盾および既存躯体の確認が必要な箇所を「資料名・ページ番号・図番」付きで全件リスト化せよ。\n資料に明記されていない事項は絶対に推測で補わず「記載なし・要質疑」と出力せよ。\nその上で、発注者・設計監理者の承諾を引き出す丁寧かつ論理的な質疑書ドラフトを作成せよ。'
    },
    {
      id: 'preset-3',
      cat: '工程管理・段取り',
      title: '【黄金型】制約条件付き工程試算＆手待ちゼロのリカバリー3案',
      prompt: '以下の現場条件（居住者あり／作業時間8:30〜17:00／土日休工／雨天予備日等）で工程のクリティカルパスを試算せよ。\nまず、この条件で無理や干渉が出そうなリスク箇所をAIから3点逆質問・指摘せよ。\n次に、資材遅延や雨天順延が発生した場合に「職人の手待ちゼロ・近隣クレーム最小」で工期内に収めるリカバリー工程案を3パターン比較表で提示せよ。'
    },
    {
      id: 'preset-4',
      cat: '契約・法務・安全監査',
      title: '【黄金型】請負契約約款 リスク条項監査＆現実的修正案3選',
      prompt: '公共工事標準請負契約約款を比較基準とし、添付の契約書・注文書から受注者に著しく不利な条項（支払サイト・違約金・契約不適合責任・スライド条項欠落・一方的解除権）を条文番号付きで抽出せよ。\n法改正が関わる箇所は断定せず「要最新条文確認」と明記せよ。\n抽出したリスクごとに、発注者の立場も尊重しつつ当社が飲める現実的な修正案を3パターン提案せよ。'
    },
    {
      id: 'preset-5',
      cat: '現場記録・顧客対応',
      title: '【黄金型】現場音声メモ ➔ 朝礼KY是正＆居住者案内文 同時生成',
      prompt: '以下の現場巡視メモ（音声入力）をもとに、次の2つを作成せよ。\n① 朝礼で職人へ簡潔かつ具体的に刺さる「是正指示・本日のKY（危険予知）ポイント」箇条書き\n② 騒音・高圧洗浄・洗濯物干し等に配慮し、居住者様が思わず協力したくなる丁寧で安心感のある「お知らせ案内文」\n※日時や数値がメモにない箇所は勝手に埋めず【要入力】と空欄にせよ。'
    },
    {
      id: 'preset-6',
      cat: '業務アプリ・仕組み化',
      title: '【黄金型】現場チェック基準の型化・HIROアプリ仕様設計',
      prompt: 'ベテランの経験則に依存している以下の現場業務を、誰でも同じ精度でチェックできる仕組みへ落とし込みたい。\n1. 現場担当者がスマホ片手で迷わない画面フロー・必須入力項目\n2. 抜け漏れを防ぐ自動チェックロジックと警告条件\n3. オフライン動作・現場運用を前提とした実装設計案\nまず現場実務で抜け落ちがちな前提条件を3点逆質問してから設計案を提示せよ。'
    }
  ];

  const GATES_DATA = [
    { id: 1, title: '1. 武器の使い分け', desc: '現場での音声・写真インプットと、一次資料を限定した厳密照合（Rank S）を適切に使い分けたか？' },
    { id: 2, title: '2. ソースの鮮度', desc: 'AIに読み込ませた図面・仕様書・約款は、最新の設計変更・追補を反映した確定版か？' },
    { id: 3, title: '3. 信用度ランクの確認', desc: 'その出力は「一次資料からの抽出（Rank S/A）」か、「AIの一般推論・推測（Rank B/C）」かを区別したか？' },
    { id: 4, title: '4. 事実と推測の分離', desc: 'AIが資料外の推測で補った箇所をすべて洗い出し、一次資料と1対1で突合したか？' },
    { id: 5, title: '5. 検算と抜け漏れ確認', desc: '数量・単価・消費税・工期日数・法定届出期限を人間の手で検算し、付帯工事の抜けを補完したか？' },
    { id: 6, title: '6. 不可逆操作の承認管理', desc: 'ファイル削除・上書き、外部メール送信、工事写真台帳への登録など取り返しのつかない操作を人間が承認したか？' },
    { id: 7, title: '7. 監督者の最終検印', desc: '発注者・元請・下請・監理者・行政に対し、「自分が全責任を取る」と言い切れる状態になっているか？' }
  ];

  const RANK_INFO = {
    S: {
      cls: 'os-notice-ok',
      html: '<strong>【Rank S：ソース限定・出典明示型｜信用度 85〜95%】</strong><br>代表業務：特記仕様書の指定材料抽出、契約約款の条文照会、過去質疑回答DB検索。<br><strong>▶ 必須ゲートS：</strong>①渡した資料自体が最新版（設計変更反映済）か確認 ／ ②明示された引用ページ・条文を人間が原文で目視確認。'
    },
    A: {
      cls: 'os-notice-info',
      html: '<strong>【Rank A：構造化・計算・差分比較型｜信用度 60〜80%】</strong><br>代表業務：図面と仕様書の不一致リスト、見積3社の横並び比較表、訂正指示書 vs 修正ファイル照合、工程計算。<br><strong>▶ 必須ゲートA：</strong>①合計値・消費税・掛け率を電卓/Excelで検算（桁間違い・㎡とm混同注意） ／ ②養生・廃材処分・届出等の「記載漏れ項目」を図面から人間が補完。'
    },
    B: {
      cls: 'os-notice-warn',
      html: '<strong>【Rank B：法令解釈・一般知識推論型｜信用度 40〜60%】</strong><br>代表業務：建設業法・安衛法・建基法の要件整理、自治体要綱・届出基準、標準歩掛かり提案。<br><strong>▶ 必須ゲートB：</strong>①最新の法令原文・国交省ガイドライン・自治体要綱と1対1照合（旧改正混入に注意） ／ ②判断が割れる案件は監理者・行政窓口・専門家へ確認。'
    },
    C: {
      cls: 'os-notice-danger',
      html: '<strong>【Rank C：ゼロ生成・推測補完型｜信用度 20〜40%】</strong><br>代表業務：未確認の現場寸法・納まり推測、完成予想パース・改修イメージ画像、根拠なき概算見積。<br><strong>▶ 必須ゲートC：</strong>①現場実測値・既存躯体状況でゼロから再検証 ／ ②生成画像は「イメージ図」と明記し、工事写真台帳などの証拠書類には絶対使用禁止！'
    }
  };

  const ONBOARD_DATA = [
    {
      week: 'WEEK 1｜まずは触る・話す（心理的ハードルをゼロに）',
      items: [
        'スマホまたはPCで「Google Gemini」（またはHIRO AI）を開き、ログインを完了した',
        '業務外の雑談や疑問でOKなので、マイク音声または短文で1日1回話しかけた',
        'AIの返事に対し「もっと短くして」「1年目向けに言い換えて」と1回だけダメ出し（追加注文）をした'
      ]
    },
    {
      week: 'WEEK 2｜身の回りの雑務を任せる（60点の下書き感覚を掴む）',
      items: [
        '箇条書きメモや音声メモから、日報・連絡メール・朝礼伝達事項の下書きを作らせた',
        '出てきた文章に「お客様向けに丁寧に」「職人向けに短く」と対話でトーン修正させた',
        '最後に自分の目で全文チェックしてOKを出してから送信・提出した'
      ]
    },
    {
      week: 'WEEK 3｜写真・PDFを見せて拾わせる（実行部隊として実務接続）',
      items: [
        '黒板・手書きメモ・現場写真をAIに見せて、文字起こしや表整理・危険箇所抽出を試した',
        '仕様書PDFや見積書を読み込ませ、該当ページ・確認点・抜け漏れチェックを試した',
        '「推測せず記載なしと出せ」の制約を入れて、信用度ランク（S〜C）と7ゲートを意識できた'
      ]
    }
  ];

  const STARTER_PROMPTS = [
    { role: '若手・新入社員', title: '専門用語・先輩の指示の噛み砕き', text: 'さっき現場で先輩から「○○の取り合いと養生を確認しておけ」と言われました。建設1年目にも分かるように、何をどういう順番で確認すればいいか3つのポイントで教えてください。' },
    { role: '若手・新入社員', title: '日報・報連相のたたき台作成', text: '今日やった作業は以下の通りです（ここに箇条書きメモを貼付）。これをもとに上司へ提出する簡潔な日報の下書きを作ってください。分からない部分は勝手に書かず「要確認」にしてください。' },
    { role: '現場代理人・職長・職人', title: '音声入力での朝礼・是正・段取りメモ整理', text: '今から現場の状況と明日の段取りを喋るから、①職人向けの連絡・是正事項、②元請けへの報告事項、の2つに分けて箇条書きにまとめて。（続けて音声で自由に話す）' },
    { role: '現場代理人・職長・職人', title: '黒板・手書きメモ写真の表データ化', text: '（現場や黒板・手書きメモの写真を添付して）この写真に書かれている文字と数値をテキストに起こして、見やすい表に整理してください。読み取れない箇所は推測せず「判読不可」にしてください。' },
    { role: '事務・バックオフィス', title: '居住者向けお知らせ文の下書き', text: '来週○月○日の9時〜15時に、○○マンションで高圧洗浄作業を行います。洗濯物の外干しを控えていただくよう、居住者様向けの丁寧で角が立たないお知らせ文を作ってください。' },
    { role: '事務・バックオフィス', title: '長文メール・資料の要点＆宿題抜き出し', text: '（長いメールや資料を貼り付けて）この文章の要点を3行でまとめてください。また、こちらが返信・対応しなければならない宿題事項（期限含む）だけを箇条書きで抜き出してください。' }
  ];

  function createDefaultCommanderData() {
    return {
      assets: JSON.parse(JSON.stringify(DEFAULT_ASSETS)),
      recoveries: [],
      gateHistory: [],
      onboardChecks: Array(9).fill(false)
    };
  }

  function ensureCommanderData(vault) {
    if (!vault.commander || typeof vault.commander !== 'object') {
      vault.commander = createDefaultCommanderData();
    } else {
      const def = createDefaultCommanderData();
      if (!Array.isArray(vault.commander.assets) || vault.commander.assets.length === 0) {
        vault.commander.assets = def.assets;
      }
      if (!Array.isArray(vault.commander.recoveries)) vault.commander.recoveries = [];
      if (!Array.isArray(vault.commander.gateHistory)) vault.commander.gateHistory = [];
      if (!Array.isArray(vault.commander.onboardChecks) || vault.commander.onboardChecks.length !== 9) {
        vault.commander.onboardChecks = def.onboardChecks;
      }
    }
    return vault.commander;
  }

  let hooks = null;
  let initialized = false;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function copyText(text, msg) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text)
        .then(() => hooks.showToast(msg || 'コピーしました'))
        .catch(() => fallbackCopy(text, msg));
    } else {
      fallbackCopy(text, msg);
    }
  }

  function fallbackCopy(text, msg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      hooks.showToast(msg || 'コピーしました');
    } catch (_) {
      hooks.showToast('コピーに失敗しました');
    }
    document.body.removeChild(ta);
  }

  function getCmd() {
    return ensureCommanderData(hooks.getVault());
  }

  // ---- Verify Sub-Tabs ----
  function switchSubtab(groupSelector, subName) {
    document.querySelectorAll(`${groupSelector} .os-subtab`).forEach((b) => {
      b.classList.toggle('active', b.dataset.sub === subName);
    });
    document.querySelectorAll(`${groupSelector} .os-subview`).forEach((v) => {
      v.classList.toggle('active', v.dataset.subview === subName);
    });
  }

  // ---- Trust Rank S-C ----
  function selectRank(rk) {
    document.querySelectorAll('#verifyRankGrid .os-rank-card').forEach((c) => {
      c.classList.toggle('active', c.dataset.rank === rk);
    });
    const info = RANK_INFO[rk] || RANK_INFO.S;
    const box = document.getElementById('verifyRankDetail');
    if (box) {
      box.className = `os-notice ${info.cls}`;
      box.innerHTML = info.html;
    }
  }

  // ---- 3 NG Signs ----
  function updateNgAlert() {
    const checked = [];
    document.querySelectorAll('.os-ng-chk').forEach((cb) => {
      const parent = cb.closest('.os-check-item');
      if (parent) parent.classList.toggle('danger-checked', cb.checked);
      if (cb.checked) checked.push(cb.value);
    });
    const area = document.getElementById('osNgAlertArea');
    const out = document.getElementById('osNgRebuttalPrompt');
    if (!area || !out) return;
    if (checked.length === 0) {
      area.classList.add('hidden');
      return;
    }
    area.classList.remove('hidden');
    out.textContent = `【差し戻し・厳格再出力指示（中井OS 信用度ゼロ判定）】\n直前の回答には以下の重大なNGサインが含まれているため差し戻す。\n`
      + checked.map((c, i) => `${i + 1}. ${c}`).join('\n')
      + `\n\n【修正命令】\n・一次資料に記載がない事項は絶対に推測せず「記載なし・要確認」と出力せよ。\n・すべての根拠に資料名・ページ番号・図番・条文番号を明記せよ。\n・単位・税込税抜・別途工事の境界を厳密に分離した上で最初から作り直せ。`;
  }

  // ---- 7 Gates Final Inspection ----
  function renderGatesList() {
    const wrap = document.getElementById('osGatesList');
    if (!wrap) return;
    wrap.innerHTML = GATES_DATA.map((g) => `
      <label class="os-check-item">
        <input type="checkbox" class="os-gate-chk">
        <div>
          <div class="os-ctitle">${esc(g.title)}</div>
          <div class="os-cdesc">${esc(g.desc)}</div>
        </div>
      </label>
    `).join('');
    wrap.querySelectorAll('.os-gate-chk').forEach((cb) => {
      cb.addEventListener('change', updateGateProgress);
    });
    updateGateProgress();
  }

  function updateGateProgress() {
    const chks = document.querySelectorAll('.os-gate-chk');
    let cnt = 0;
    chks.forEach((cb) => {
      const parent = cb.closest('.os-check-item');
      if (parent) parent.classList.toggle('checked', cb.checked);
      if (cb.checked) cnt++;
    });
    const badge = document.getElementById('osGateCounter');
    const btn = document.getElementById('osSignGateBtn');
    if (badge) badge.textContent = `${cnt} / 7 完了`;
    if (btn) btn.disabled = cnt !== 7;
  }

  function resetGates() {
    document.querySelectorAll('.os-gate-chk').forEach((cb) => {
      cb.checked = false;
    });
    updateGateProgress();
  }

  async function recordGateApproval() {
    const docEl = document.getElementById('osGateDocName');
    const signerEl = document.getElementById('osGateSigner');
    const session = hooks.getSession();
    const doc = (docEl && docEl.value.trim()) || '名称未入力の提出物・現場指示';
    const signer = (signerEl && signerEl.value.trim()) || (session && session.name) || '監督者';
    const now = new Date();
    const ts = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const cmd = getCmd();
    cmd.gateHistory.unshift({ id: 'g_' + Date.now(), ts, doc, signer });
    cmd.gateHistory = cmd.gateHistory.slice(0, 60);
    await hooks.saveVault();
    renderGateHistory();
    resetGates();
    if (docEl) docEl.value = '';
    hooks.showToast('✅ 監督者最終検印（7/7ゲート通過）を暗号化領域に記録しました');
  }

  function renderGateHistory() {
    const wrap = document.getElementById('osGateHistoryList');
    if (!wrap) return;
    const list = getCmd().gateHistory || [];
    if (!list.length) {
      wrap.innerHTML = '<div style="font-size:12.5px;color:var(--text-muted);">まだ検印ログはありません。外部提出・現場指示前に7ゲートを通過させると暗号化Vaultに記録されます。</div>';
      return;
    }
    wrap.innerHTML = list.slice(0, 12).map((h) => `
      <div class="os-asset-card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div>
          <div class="os-asset-title">✅ ${esc(h.doc)}</div>
          <div style="font-size:11.5px;color:var(--text-sub);margin-top:2px;">検印日時：${esc(h.ts)} ｜ 最終責任者：${esc(h.signer)}（7/7ゲート通過）</div>
        </div>
        <button type="button" class="btn btn-outline btn-sm os-copy-gate-btn" data-id="${esc(h.id)}">📋 証跡コピー</button>
      </div>
    `).join('');
    wrap.querySelectorAll('.os-copy-gate-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = list.find((x) => x.id === btn.dataset.id);
        if (item) {
          copyText(`【HIRO AI 最終点検7ゲート検印済】\n対象：${item.doc}\n検印日時：${item.ts}\n最終責任者：${item.signer}`, '検印証跡をコピーしました');
        }
      });
    });
  }

  // ---- Failure Recovery & Org Prompt Assets ----
  async function saveRecoveryLog() {
    const titleEl = document.getElementById('osRecTitle');
    const catEl = document.getElementById('osRecCat');
    const causeEl = document.getElementById('osRecCause');
    const fixEl = document.getElementById('osRecFix');
    const promoteEl = document.getElementById('osRecPromote');

    const title = titleEl.value.trim();
    const cat = catEl.value;
    const cause = causeEl.value.trim();
    const fix = fixEl.value.trim();
    const promote = promoteEl.checked;

    if (!title || !fix) {
      hooks.showToast('STEP 1（異常・矛盾の内容）とSTEP 3（軌道修正指示）を入力してください', 3200);
      return;
    }

    const now = new Date();
    const ts = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}`;
    const cmd = getCmd();
    cmd.recoveries.unshift({ id: 'r_' + Date.now(), ts, title, cat, cause, fix, promoted: promote });
    cmd.recoveries = cmd.recoveries.slice(0, 60);

    if (promote) {
      cmd.assets.unshift({
        id: 'rec_' + Date.now(),
        cat,
        title: `【挽回昇格】${title}`,
        prompt: fix
      });
    }

    await hooks.saveVault();
    renderAssets();
    renderRecoveries();
    titleEl.value = '';
    causeEl.value = '';
    fixEl.value = '';
    hooks.showToast(promote ? '♻️ 挽回ログを保存し、組織プロンプト資産庫へ昇格しました！' : '♻️ 挽回ログを保存しました');
  }

  function renderAssets() {
    const wrap = document.getElementById('osAssetsList');
    const badge = document.getElementById('osAssetCountBadge');
    if (!wrap) return;
    const q = ((document.getElementById('osAssetSearch') || {}).value || '').trim().toLowerCase();
    const cat = ((document.getElementById('osAssetFilter') || {}).value) || 'ALL';
    const all = getCmd().assets || [];
    const filtered = all.filter((a) => {
      const okCat = cat === 'ALL' || a.cat === cat;
      const okQ = !q || a.title.toLowerCase().includes(q) || a.prompt.toLowerCase().includes(q) || a.cat.toLowerCase().includes(q);
      return okCat && okQ;
    });
    if (badge) badge.textContent = `${filtered.length} / ${all.length} 型`;
    if (!filtered.length) {
      wrap.innerHTML = '<div style="font-size:12.5px;color:var(--text-muted);">該当する標準プロンプトがありません。</div>';
      return;
    }
    wrap.innerHTML = filtered.map((a) => `
      <div class="os-asset-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <div class="os-asset-title">${esc(a.title)}</div>
          <span class="os-pill os-pill-gold">${esc(a.cat)}</span>
        </div>
        <div class="os-asset-body">${esc(a.prompt)}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm os-asset-copy" data-id="${esc(a.id)}">📋 コピー</button>
          <button type="button" class="btn btn-gold btn-sm os-asset-load" data-id="${esc(a.id)}">🏗️ 現場AIへ投入</button>
          ${a.id.startsWith('preset-') ? '' : `<button type="button" class="btn btn-outline btn-sm os-asset-del" data-id="${esc(a.id)}">🗑️ 削除</button>`}
        </div>
      </div>
    `).join('');

    wrap.querySelectorAll('.os-asset-copy').forEach((btn) => {
      btn.addEventListener('click', () => {
        const a = all.find((x) => x.id === btn.dataset.id);
        if (a) copyText(a.prompt, `「${a.title}」をコピーしました`);
      });
    });
    wrap.querySelectorAll('.os-asset-load').forEach((btn) => {
      btn.addEventListener('click', () => {
        const a = all.find((x) => x.id === btn.dataset.id);
        if (a) hooks.loadToFieldAI(a.prompt, `「${a.title}」を現場AI入力欄へセットしました`);
      });
    });
    wrap.querySelectorAll('.os-asset-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cmd = getCmd();
        cmd.assets = cmd.assets.filter((x) => x.id !== btn.dataset.id);
        await hooks.saveVault();
        renderAssets();
        hooks.showToast('プロンプトを削除しました');
      });
    });
  }

  function renderRecoveries() {
    const wrap = document.getElementById('osRecoveryList');
    if (!wrap) return;
    const list = getCmd().recoveries || [];
    if (!list.length) {
      wrap.innerHTML = '<div style="font-size:12.5px;color:var(--text-muted);">まだ挽回履歴はありません。AIの誤りを検知したら上の4ステップで記録し、組織の知恵として蓄積しましょう。</div>';
      return;
    }
    wrap.innerHTML = list.map((r) => `
      <div class="os-asset-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:5px;">
          <div class="os-asset-title">${esc(r.title)}</div>
          <span class="os-pill ${r.promoted ? 'os-pill-green' : 'os-pill-gold'}">${esc(r.ts)} ｜ ${r.promoted ? '組織資産へ昇格済' : 'ログ記録'}</span>
        </div>
        ${r.cause ? `<div style="font-size:12px;color:var(--text-sub);margin-bottom:4px;"><strong>自己帰属原因：</strong>${esc(r.cause)}</div>` : ''}
        <div style="font-size:12px;color:var(--navy-900);white-space:pre-wrap;"><strong>修正指示：</strong>${esc(r.fix)}</div>
      </div>
    `).join('');
  }

  // ---- Guide: Beginner 3-Week Onboarding ----
  function renderOnboarding() {
    const wrap = document.getElementById('osOnboardSteps');
    if (!wrap) return;
    const checks = getCmd().onboardChecks;
    let idx = 0;
    wrap.innerHTML = ONBOARD_DATA.map((w) => {
      const itemsHtml = w.items.map((text) => {
        const i = idx++;
        const ch = !!checks[i];
        return `
          <label class="os-check-item ${ch ? 'checked' : ''}">
            <input type="checkbox" class="os-onboard-chk" data-idx="${i}" ${ch ? 'checked' : ''}>
            <div class="os-ctitle" style="font-weight:700;">${esc(text)}</div>
          </label>
        `;
      }).join('');
      return `<div style="margin-bottom:14px;"><div style="font-size:13px;font-weight:800;color:var(--navy-900);margin-bottom:6px;">${esc(w.week)}</div>${itemsHtml}</div>`;
    }).join('');

    wrap.querySelectorAll('.os-onboard-chk').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const i = Number(cb.dataset.idx);
        const cmd = getCmd();
        cmd.onboardChecks[i] = cb.checked;
        cb.closest('.os-check-item').classList.toggle('checked', cb.checked);
        updateOnboardProgress();
        await hooks.saveVault();
      });
    });
    updateOnboardProgress();

    const starterWrap = document.getElementById('osStarterPrompts');
    if (starterWrap) {
      starterWrap.innerHTML = STARTER_PROMPTS.map((sp, i) => `
        <div class="os-asset-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
            <div class="os-asset-title">${esc(sp.title)}</div>
            <span class="os-pill os-pill-navy">${esc(sp.role)}</span>
          </div>
          <div style="font-size:12.5px;color:var(--text-sub);margin-bottom:8px;">「${esc(sp.text)}」</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm os-starter-copy" data-idx="${i}">📋 声かけをコピー</button>
            <button type="button" class="btn btn-gold btn-sm os-starter-load" data-idx="${i}">🏗️ 現場AIで試す</button>
          </div>
        </div>
      `).join('');
      starterWrap.querySelectorAll('.os-starter-copy').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sp = STARTER_PROMPTS[Number(btn.dataset.idx)];
          copyText(sp.text, '声かけ例をコピーしました！Geminiへそのまま貼付できます');
        });
      });
      starterWrap.querySelectorAll('.os-starter-load').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sp = STARTER_PROMPTS[Number(btn.dataset.idx)];
          hooks.loadToFieldAI(sp.text, '声かけ例を現場AI欄へセットしました！');
        });
      });
    }
  }

  function updateOnboardProgress() {
    const checks = getCmd().onboardChecks || [];
    const done = checks.filter(Boolean).length;
    const pct = Math.round((done / 9) * 100);
    const txt = document.getElementById('osOnboardPctText');
    const bar = document.getElementById('osOnboardBar');
    if (txt) txt.textContent = `${done} / 9 完了 (${pct}%)`;
    if (bar) bar.style.width = `${pct}%`;
  }

  // ---- Guide: Free vs Paid Evaluator & ROI Simulator ----
  function evaluatePlan() {
    const chks = document.querySelectorAll('.os-plan-chk');
    let cnt = 0;
    chks.forEach((cb) => {
      const parent = cb.closest('.os-check-item');
      if (parent) parent.classList.toggle('checked', cb.checked);
      if (cb.checked) cnt++;
    });
    const box = document.getElementById('osPlanResultBox');
    if (!box) return;
    if (cnt === 0) {
      box.className = 'os-notice os-notice-ok';
      box.innerHTML = '<strong>🟢 判定：無料プランで十分いけます！（現状維持OK）</strong><br>日常の調べもの・メールや日報の下書き・音声メモ整理が中心であれば、無理に課金せず無料プランのまま十二分に戦力化できます。';
    } else {
      box.className = 'os-notice os-notice-info';
      box.innerHTML = `<strong>🔵 判定：有料版（上位プラン）へ切り替える合図です！（該当 ${cnt} / 4項目）</strong><br>すでにAIを実務の「実行部隊」として使いこなすフェーズです。ベテラン参謀レベルの推論力と超大容量コンテキストを活用することで、月額数千円に対して10倍〜100倍以上の投資対効果が期待できます。`;
    }
  }

  function calcRoi() {
    const wage = Math.max(500, Number((document.getElementById('osRoiWage') || {}).value) || 4000);
    const hrs = Math.max(0.5, Number((document.getElementById('osRoiHours') || {}).value) || 15);
    const cost = Math.max(100, Number((document.getElementById('osRoiCost') || {}).value) || 2900);
    const value = Math.round(wage * hrs);
    const net = value - cost;
    const mult = value / cost;
    const payMinsPerDay = ((cost / wage) * 60) / 20;

    const setT = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setT('osRoiValue', `${value.toLocaleString()}円`);
    setT('osRoiNet', `${net >= 0 ? '+' : ''}${net.toLocaleString()}円`);
    setT('osRoiMult', `${mult.toFixed(1)} 倍`);
    setT('osRoiPay', `1日 ${payMinsPerDay.toFixed(1)}分`);
  }

  // ---- Init & Bind Once ----
  function init(appHooks) {
    hooks = appHooks;
    if (!initialized) {
      initialized = true;

      // Subtab clicks for verify and guide
      document.querySelectorAll('#view-verify .os-subtab').forEach((b) => {
        b.addEventListener('click', () => switchSubtab('#view-verify', b.dataset.sub));
      });
      document.querySelectorAll('#view-guide .os-subtab').forEach((b) => {
        b.addEventListener('click', () => switchSubtab('#view-guide', b.dataset.sub));
      });

      // Rank cards
      document.querySelectorAll('#verifyRankGrid .os-rank-card').forEach((c) => {
        c.addEventListener('click', () => selectRank(c.dataset.rank));
      });

      // NG checkboxes
      document.querySelectorAll('.os-ng-chk').forEach((cb) => {
        cb.addEventListener('change', updateNgAlert);
      });
      const copyRebuttalBtn = document.getElementById('osCopyRebuttalBtn');
      if (copyRebuttalBtn) {
        copyRebuttalBtn.addEventListener('click', () => {
          const t = (document.getElementById('osNgRebuttalPrompt') || {}).textContent || '';
          copyText(t, '差し戻しプロンプトをコピーしました');
        });
      }
      const sendRebuttalBtn = document.getElementById('osSendRebuttalBtn');
      if (sendRebuttalBtn) {
        sendRebuttalBtn.addEventListener('click', () => {
          const t = (document.getElementById('osNgRebuttalPrompt') || {}).textContent || '';
          hooks.loadToFieldAI(t, '差し戻し指示を現場AIへセットしました！このまま再実行できます');
        });
      }

      // 7 Gates buttons
      const signBtn = document.getElementById('osSignGateBtn');
      if (signBtn) signBtn.addEventListener('click', recordGateApproval);
      const resetGateBtn = document.getElementById('osResetGateBtn');
      if (resetGateBtn) resetGateBtn.addEventListener('click', resetGates);

      // Recovery & Assets
      const saveRecBtn = document.getElementById('osSaveRecBtn');
      if (saveRecBtn) saveRecBtn.addEventListener('click', saveRecoveryLog);
      const recPromote = document.getElementById('osRecPromote');
      if (recPromote) {
        recPromote.addEventListener('change', () => {
          recPromote.closest('.os-check-item').classList.toggle('checked', recPromote.checked);
        });
      }
      const assetSearch = document.getElementById('osAssetSearch');
      if (assetSearch) assetSearch.addEventListener('input', renderAssets);
      const assetFilter = document.getElementById('osAssetFilter');
      if (assetFilter) assetFilter.addEventListener('change', renderAssets);

      // Plan & ROI
      document.querySelectorAll('.os-plan-chk').forEach((cb) => {
        cb.addEventListener('change', evaluatePlan);
      });
      ['osRoiWage', 'osRoiHours', 'osRoiCost'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', calcRoi);
      });
    }

    renderAll();
  }

  function renderAll() {
    if (!hooks) return;
    const session = hooks.getSession();
    const signerEl = document.getElementById('osGateSigner');
    if (signerEl && !signerEl.value && session && session.name) {
      signerEl.value = session.name;
    }
    selectRank('S');
    renderGatesList();
    renderGateHistory();
    renderAssets();
    renderRecoveries();
    renderOnboarding();
    evaluatePlan();
    calcRoi();
  }

  return {
    createDefaultCommanderData,
    ensureCommanderData,
    init,
    renderAll,
    switchSubtab
  };
})();
