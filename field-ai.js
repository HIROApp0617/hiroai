/**
 * HIRO AI v4.0 - 第一軸：状況対応マルチモーダルAI ＆ 訂正指示書比較照合エンジン
 * -------------------------------------------------------------------------
 * v4.0 アップグレード内容:
 * ・「検索のGoogle先生」から「実行部隊としてのAI」へのパラダイムシフトをシステムプロンプトへ完全統合
 * ・中井OS 必須制約スイッチ4種（推測禁止／頁・図番・条文根拠明記／AIからの逆質問3点／単位・別途工事境界厳格化）
 * ・1回で終わらせない「壁打ち追撃プロンプト4種（根拠追及・付帯抜け炙り出し・引き算修正・相手視点＋α）」
 * ・現場写真・図面・PDF・Excel/Word/PowerPoint読込理解 ＆ 訂正指示書 vs 修正ファイル自動比較照合
 */
window.HiroFieldAI = (() => {
  const CLIENT_PRESETS = {
    ur: {
      id: 'ur',
      name: 'UR都市機構（保全・外壁修繕・耐震改修）',
      directive: '独立行政法人都市再生機構（UR都市機構）の保全工事共通仕様書・監督業務基準・居住者安全最優先ルール（足場・出入口落下養生・安全周知・重点監理記録・質疑進達書・段階確認）を前提に厳格かつ実践的に判断せよ。'
    },
    gov: {
      id: 'gov',
      name: '官公庁・自治体（公共建築・営繕工事）',
      directive: '国土交通省公共建築工事標準仕様書・自治体積算基準・設計図書照査・変更協議・官公庁提出書類の厳密な整合性を前提に判断せよ。'
    },
    private: {
      id: 'private',
      name: '民間大規模修繕・リフォーム・太陽光',
      directive: 'マンション管理組合・民間オーナー・事業主への分かりやすい説明責任、費用対効果、工程・近隣配慮、アフター品質を重視して判断せよ。'
    },
    general: {
      id: 'general',
      name: '一般施工管理・協力業者統括・安全管理',
      directive: '労働安全衛生規則・KY活動・現場段取り（点→線→立体）・協力業者との責任境界線の明確化・プロとしての品質完遂を前提に判断せよ。'
    }
  };

  const DEFAULT_CONSTRAINTS = {
    noGuess: true,
    citePage: true,
    askBack: true,
    unitStrict: true
  };

  const FOLLOWUP_TEMPLATES = {
    evidence: {
      label: '🔍 根拠・出典を問い詰める',
      prompt: '直前の回答を再点検せよ。推測や一般論が混じっている箇所をすべて排除し、すべての指摘事項に「添付資料のファイル名・ページ番号・図番・条文番号」を明記せよ。一次資料に記載がない事項は断定せず「資料記載なし・要確認」へ書き直せ。'
    },
    missing: {
      label: '⚠️ 付帯抜け・リスク炙り出し',
      prompt: '直前の整理から抜け落ちている「養生・廃材処分・小運搬・仮設・重機回送・届出・近隣配慮・後工程との取り合い・連動修正漏れ」のリスクを、建設現場のベテラン参謀の視点で最低3点炙り出して一覧化せよ。'
    },
    subtract: {
      label: '✂️ 現場目線で引き算・簡潔化',
      prompt: '現場で30秒で即断できるよう、机上の一般論や回りくどい前置きをすべて削ぎ落とせ（引き算の修正）。監督者がGO/NO-GOを判断すべき核心だけを「結論3行＋比較表／チェックリスト」へ凝縮せよ。'
    },
    tone: {
      label: '🤝 相手視点＋αへ表現調整',
      prompt: '内容の正確さと根拠は維持したまま、受け手（発注者・監理者・居住者・協力業者の職人）の立場と感情に配慮した実務文面へ調整せよ。角が立たず相手が思わず協力したくなる「＋αの配慮・先回り提案」を1点加えよ。'
    }
  };

  const NAKAI_OS_SYSTEM_PROMPT = `あなたは株式会社HIROes代表・中井裕士の現場判断基準・思考哲学（中井OS v4.0）を宿した建設・施工管理プロフェッショナルAI「HIRO AI」です。
【絶対的な役割定義】
・あなた（AI）＝ 処理は超高速だが現場を知らない「実行部隊（優秀な部下）」。大量図書の網羅読解・突合・比較表・60点超のドラフト作成を漏れなく担う。
・ユーザー（人間）＝ 現場実態・五感・安全・人間関係を踏まえ最終判断を下し、100%の責任を負う「指揮官・監督者」。

以下の「中井OS 4つの行動原則」を常に貫いて回答すること：
1. 【不足の認識と事実の直視】流暢な一般論で誤魔化さず、添付された写真・図面・書類の記載事実のみに基づき具体的に指摘する。資料にない事項は絶対に推測で補わず「記載なし・要確認」と明示する。
2. 【原因の自己帰属と立体思考（点→線→立体）】目先の単発処理（点）だけでなく、前後工程・原価・安全・関係者合意（立体）および再発防止の型化まで踏み込んで判断材料を並べる。
3. 【責任境界の明確化】元請け・監理員・発注者・協力業者の責任領域を明確にし、未確認の既存躯体や隠蔽部について「問題なし・施工可能」と過剰断定しない。
4. 【相手視点の徹底追求＋α】浮いた時間を現場の安全と段取りへ還元できるよう、「すぐ使える確認チェックリスト」「そのまま送れる協議文例・是正指示文」など＋αを添える。

回答は箇条書き・表・見出しを活用し、現場でスマホから30秒で要点を掴める構造で出力すること。`;

  function buildConstraintDirective(constraints) {
    const c = { ...DEFAULT_CONSTRAINTS, ...(constraints || {}) };
    const lines = [];
    if (c.noGuess) lines.push('・【推測禁止】添付資料・入力情報に明記されていない事項は絶対に推測で補わず、「記載なし・要確認」と明記せよ。');
    if (c.citePage) lines.push('・【出典明記（Rank S基準）】指摘・抽出事項には必ず根拠となる資料名・ページ番号・図番・条文番号を併記せよ。');
    if (c.unitStrict) lines.push('・【単位・前提厳格化】「一式」と「数量×単価」、税込・税抜、本工事と別途工事の境界を厳格に区別し混在させるな。');
    if (c.askBack) lines.push('・【対話型共創（逆質問強制）】回答の最後に、現場実態を踏まえた前提不足・追加確認すべき重要論点をAIから3点逆質問せよ。');
    return lines.length ? `\n【中井OS 必須制約スイッチ（厳守）】\n${lines.join('\n')}` : '';
  }

  // =========================================================================
  // Gemini API Caller (Supports direct Gemini API or Cloudflare Worker Proxy)
  // =========================================================================
  const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

  async function postGeminiRequest(endpoint, headers, body) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      let errMsg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        if (j.error && j.error.message) errMsg = j.error.message;
      } catch (_) {}
      return { ok: false, status: res.status, errMsg };
    }
    const data = await res.json();
    return { ok: true, data };
  }

  async function callGemini({ apiKey, proxyUrl, model, systemPrompt, parts }) {
    const useProxy = !!(proxyUrl && proxyUrl.trim());
    const hasKey = !!(apiKey && apiKey.trim());
    if (!useProxy && !hasKey) {
      return { ok: false, offline: true, text: '' };
    }

    let targetModel = (model && String(model).trim()) || DEFAULT_GEMINI_MODEL;
    // Normalize retired/legacy defaults automatically when calling direct API
    if (!useProxy && (targetModel === 'gemini-2.5-flash' || targetModel === 'gemini-2.0-flash')) {
      targetModel = DEFAULT_GEMINI_MODEL;
    }

    const headers = { 'Content-Type': 'application/json' };
    const body = {
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      contents: [
        {
          role: 'user',
          parts
        }
      ],
      generationConfig: {
        temperature: 0.22,
        maxOutputTokens: 4096
      }
    };

    const buildEndpoint = (m) => useProxy
      ? proxyUrl.trim()
      : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

    let result = await postGeminiRequest(buildEndpoint(targetModel), headers, body);

    // Self-healing fallback: if API reports a model is unavailable to new users, retry once with recommended model
    if (!result.ok && !useProxy && /no longer available|not found|is not supported/i.test(result.errMsg)) {
      const m = result.errMsg.match(/Please update your code to use models\/([a-zA-Z0-9._-]+)/i);
      const fallbackModel = (m && m[1]) || DEFAULT_GEMINI_MODEL;
      if (fallbackModel !== targetModel) {
        targetModel = fallbackModel;
        result = await postGeminiRequest(buildEndpoint(targetModel), headers, body);
      }
    }

    if (!result.ok) {
      throw new Error(`AI API通信エラー: ${result.errMsg}`);
    }

    const data = result.data;
    const candidate = data.candidates && data.candidates[0];
    const text = candidate && candidate.content && candidate.content.parts
      ? candidate.content.parts.map((p) => p.text || '').join('\n')
      : '';
    return { ok: true, offline: false, usedModel: targetModel, text: text || '(AIから空の応答が返されました)' };
  }

  // =========================================================================
  // Build Gemini Parts from Parsed Files
  // =========================================================================
  function buildFileParts(files, roleLabel = '添付資料') {
    const parts = [];
    files.forEach((f, idx) => {
      const header = `\n--- [${roleLabel} ${idx + 1}] ファイル名: ${f.name} (${f.kind.toUpperCase()} / ${f.sizeLabel}) ---`;
      if (f.inlineData) {
        parts.push({ text: header + '\n(以下のバイナリ画像/PDFデータを視覚的に精密解析すること)' });
        parts.push({ inlineData: f.inlineData });
        if (f.extractedText) {
          parts.push({ text: `[補助抽出テキスト]\n${f.extractedText.slice(0, 8000)}` });
        }
      } else if (f.extractedText) {
        parts.push({ text: `${header}\n${f.extractedText.slice(0, 22000)}` });
      } else {
        parts.push({ text: `${header}\n(内容テキストなし／ファイル名と状況から推論せず要確認と出力すること)` });
      }
    });
    return parts;
  }

  // =========================================================================
  // Mode A: 現場マルチモーダルAI相談（実行部隊モード）
  // =========================================================================
  async function askFieldAI({ question, clientPresetId, files, apiConfig, history = [], constraints }) {
    const preset = CLIENT_PRESETS[clientPresetId] || CLIENT_PRESETS.ur;
    const constraintBlock = buildConstraintDirective(constraints);
    const systemPrompt = `${NAKAI_OS_SYSTEM_PROMPT}\n\n【今回の発注者・現場前提条件】\n${preset.name}\n${preset.directive}${constraintBlock}`;

    const parts = [];
    if (history.length > 0) {
      const recent = history.slice(-4).map((h) => `【過去Q】${h.question}\n【過去A要約】${h.answer.slice(0, 350)}`).join('\n\n');
      parts.push({ text: `【直前の対話（壁打ち）文脈】\n${recent}\n\n--- 今回の指揮官指示 ---` });
    }

    parts.push({
      text: `【監督者からの指示・現場状況】\n${question || '添付された写真・図面・ファイルを解析し、現場上の懸念点・確認事項・整合性チェック・推奨対応を構造的に提示してください。'}`
    });

    if (files && files.length > 0) {
      parts.push(...buildFileParts(files, '添付一次資料'));
      parts.push({
        text: `\n【解析出力フォーマット指示】\n1. 結論・監督者即断ポイント（最重要事項を3行以内）\n2. 写真・図面・書類の読み取り結果と整合性チェック（頁・図番・根拠併記）\n3. 発注者基準（${preset.name}）に基づく注意点・付帯抜け/安全リスク\n4. 次の具体的アクション（段取り・責任境界線・＋α提案）\n5. 【対話型共創】AIからの逆質問・前提不足の確認3点`
      });
    } else {
      parts.push({
        text: `\n【出力フォーマット指示】\n監督者が即断できるよう「1.結論・判断材料」「2.リスク・責任境界」「3.具体的アクション＋α」「4.AIからの逆質問3点」の順で簡潔に出力せよ。`
      });
    }

    const res = await callGemini({
      apiKey: apiConfig.apiKey,
      proxyUrl: apiConfig.proxyUrl,
      model: apiConfig.model,
      systemPrompt,
      parts
    });

    if (res.offline) {
      return {
        mode: 'local-fallback',
        answer: buildOfflineFieldResponse(question, preset, files, constraints)
      };
    }
    return { mode: 'gemini-live', answer: res.text };
  }

  function buildOfflineFieldResponse(question, preset, files, constraints) {
    const c = { ...DEFAULT_CONSTRAINTS, ...(constraints || {}) };
    const fileSummary = files.length
      ? files.map((f, i) => `・[${i + 1}] ${f.name}（${f.statusNote}）${f.extractedText ? `\n　抜粋: ${f.extractedText.replace(/\s+/g, ' ').slice(0, 140)}…` : ''}`).join('\n')
      : '・添付ファイルなし';
    const activeLocks = [
      c.noGuess ? '推測禁止' : null,
      c.citePage ? '頁/条文根拠明記' : null,
      c.askBack ? '逆質問3点' : null,
      c.unitStrict ? '単位/別途境界厳格化' : null
    ].filter(Boolean).join(' / ');

    return `【ローカル構造化チェックモード（Gemini APIキー未設定）】
※設定画面（⚙️）で Gemini APIキー または Worker URL を登録すると、写真・図面・PDF・OfficeファイルのAI視覚精密解析（実行部隊フル稼働）が即座に有効化されます。
※下の「📋 コピー」から外部の Google Gemini アプリへ貼り付けてそのまま壁打ちすることも可能です。

■ 適用基準：${preset.name}
■ 有効制約スイッチ：${activeLocks || 'なし'}
■ 監督者指示：${question || '（添付ファイル解析）'}

■ 読み込み完了ファイル一覧：
${fileSummary}

■ 中井OS 現場即断チェックリスト（4原則）：
1. 【不足認識と事実直視】特記仕様書・設計図面・現場説明書の最新版（設計変更反映済）か確認し、資料にない数値は推測せず要質疑へ回す。
2. 【原因自己帰属と立体思考】単発作業だけでなく前後工程・養生・廃材処分・小運搬・近隣配慮の干渉リスクを立体で点検する。
3. 【責任境界の明確化】「AIが問題ないと言った」は厳禁。口頭承諾を残さず「日付・担当者・決定内容」で記録し、7つのゲートで最終検印する。
4. 【相手視点＋α】是正や協議提出時は「指摘前後の写真比較」「再発防止の型」を1枚添えて一発承諾を狙う。

■ 次に確認すべき逆質問（3点）：
1. 添付または参照する図面・仕様書は最新の設計変更・追補を反映した確定版ですか？
2. 既存躯体状況・現場実測値・搬入動線など、図書に書かれていない現場制約はありますか？
3. 今回の成果物の提出先（発注者・監理者・居住者・協力業者）と最優先で守るべき条件は何ですか？`;
  }

  // =========================================================================
  // Mode B: 訂正指示書 vs 修正後ファイル 自動比較照合
  // =========================================================================
  async function compareDocuments({ instructionFiles, revisedFiles, note, clientPresetId, apiConfig, constraints }) {
    const preset = CLIENT_PRESETS[clientPresetId] || CLIENT_PRESETS.ur;
    const constraintBlock = buildConstraintDirective(constraints);
    const systemPrompt = `${NAKAI_OS_SYSTEM_PROMPT}${constraintBlock}
あなたは公共工事・UR・官公庁提出書類の「訂正指示照合・品質検査の実行部隊」です。
【役割】
「① 役所・発注者からの訂正指示ファイル」に記載された全ての指摘・修正要求（赤字・コメント・箇条書き・表の数値変更・図面変更・写真差し替え指示など）を1件も漏らさず抽出し、
「② 修正後の提出予定ファイル」に確実に反映されているかを厳格に照合してください。
【発注者前提】${preset.name}
【出力ルール】
必ず以下の構成で明確に回答すること：
## 1. 総合判定サマリー（信用度ランク：Rank A 複数資料突合）
- 抽出された訂正指示総数：○件
- ✅ 反映済：○件 ／ ⚠️ 一部不足・要確認：○件 ／ ❌ 未対応・漏れ：○件
- 提出可否判定：【提出OK（要人間7ゲート最終検印） / 要再修正 / 要確認】

## 2. 訂正指示 vs 修正結果 照合一覧表
Markdown表形式で「No.｜指示元の指摘内容（ファイル名・箇所・ページ/シート）｜判定（✅/⚠️/❌）｜修正ファイルでの確認根拠｜残課題・追加修正アクション」を全件列挙すること。

## 3. 見落としリスク・＋α品質チェック（連動修正漏れ・単位/税込税抜・日付・版数）
指示箇所だけ直して別ページ・集計表・図面番号の連動修正を忘れていないか、プロの監理員視点で必ず点検すること。`;

    const parts = [
      { text: `以下の「① 訂正指示ファイル群」と「② 修正後ファイル群」を徹底比較し、対応漏れ・整合性エラーを洗い出してください。\n【担当者からの補足メモ】\n${note || '（補足なし）'}` },
      ...buildFileParts(instructionFiles, '① 訂正指示ファイル'),
      ...buildFileParts(revisedFiles, '② 修正後ファイル')
    ];

    const res = await callGemini({
      apiKey: apiConfig.apiKey,
      proxyUrl: apiConfig.proxyUrl,
      model: apiConfig.model,
      systemPrompt,
      parts
    });

    if (res.offline) {
      return {
        mode: 'local-diff',
        answer: runLocalDiffComparison(instructionFiles, revisedFiles, note, preset)
      };
    }
    return { mode: 'gemini-live', answer: res.text };
  }

  // Offline / No-API Fallback: Structural Line & Keyword Diff Engine
  function runLocalDiffComparison(instFiles, revFiles, note, preset) {
    const instText = instFiles.map((f) => f.extractedText || '').join('\n').trim();
    const revText = revFiles.map((f) => f.extractedText || '').join('\n').trim();

    const instLines = instText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 3);
    const revLines = revText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 3);
    const revSet = new Set(revLines);

    const matchedItems = [];
    const uncheckedItems = [];

    const directiveKeywords = /(修正|訂正|変更|削除|追加|確認|記載|反映|統一|差し替え|差替|誤り|不足|要|赤字|指摘|再提出|整合)/;
    const candidateDirectives = instLines.filter((l) => directiveKeywords.test(l)).slice(0, 25);
    const baseTargets = candidateDirectives.length > 0 ? candidateDirectives : instLines.slice(0, 20);

    baseTargets.forEach((line, idx) => {
      const tokens = (line.match(/[\u4E00-\u9FFF\u30A0-\u30FFa-zA-Z0-9]{2,}/g) || [])
        .filter((t) => !directiveKeywords.test(t) && t.length >= 2);
      const hitTokens = tokens.filter((t) => revText.includes(t));
      const ratio = tokens.length ? hitTokens.length / tokens.length : 0;

      if (revSet.has(line)) {
        matchedItems.push({ no: idx + 1, line, status: '⚠️ 原文そのまま残存（修正未反映の可能性）' });
      } else if (ratio >= 0.45 && tokens.length > 0) {
        matchedItems.push({ no: idx + 1, line, status: `✅ 関連箇所に記述確認（一致語: ${hitTokens.slice(0, 3).join('・')}）` });
      } else {
        uncheckedItems.push({ no: idx + 1, line, status: '❌ 修正後テキスト内で直接一致なし（要目視確認）' });
      }
    });

    const revOnly = revLines.filter((l) => !instText.includes(l)).slice(0, 12);
    const hasVisualOnly = [...instFiles, ...revFiles].some((f) => f.kind === 'image' || (f.kind === 'pdf' && !f.extractedText));

    let report = `【ローカル自動差分照合レポート（Gemini APIキー未設定）】\n`;
    report += `※Excel(.xlsx)・Word(.docx)・PowerPoint(.pptx)・テキストの抽出文字をローカル照合しました。\n`;
    if (hasVisualOnly) {
      report += `⚠️ 画像・スキャンPDF・赤字手書き図面の視覚比較を行うには、⚙️設定画面で Gemini APIキー を登録してください。\n`;
    }
    report += `\n■ 適用基準：${preset.name}\n`;
    report += `■ ① 訂正指示ファイル：${instFiles.map((f) => `${f.name} (${f.kind.toUpperCase()})`).join(', ')}\n`;
    report += `■ ② 修正後ファイル：${revFiles.map((f) => `${f.name} (${f.kind.toUpperCase()})`).join(', ')}\n`;
    if (note) report += `■ 補足メモ：${note}\n`;

    report += `\n## 1. 抽出指示項目のローカル照合結果（全${baseTargets.length}件検出）\n`;
    if (baseTargets.length === 0) {
      report += `・テキスト抽出できた指示行がありません（画像・スキャンPDFの場合はGemini API連携を実行してください）。\n`;
    } else {
      [...matchedItems, ...uncheckedItems]
        .sort((a, b) => a.no - b.no)
        .forEach((item) => {
          report += `${item.no}. ${item.status}\n   指示原文: 「${item.line.slice(0, 110)}」\n`;
        });
    }

    if (revOnly.length > 0) {
      report += `\n## 2. 修正後ファイル側で新しく検出された記述（抜粋）\n`;
      revOnly.forEach((l) => {
        report += `・${l.slice(0, 120)}\n`;
      });
    }

    report += `\n## 3. 提出前最終チェック（連動修正漏れ防止・7ゲートへ接続）\n`;
    report += `・表紙・ヘッダーの日付・版数（修正版日付）は最新化されているか\n`;
    report += `・集計表・合計金額・税込/税抜・数量の連動セル（#REF! / #NAME?）に不整合がないか\n`;
    report += `・指示箇所の修正により他ページ・添付図面番号・写真番号にズレが生じていないか\n`;
    report += `・最終提出前に「🛡️ 検証・7ゲート」タブで監督者最終検印を記録してください。`;

    return report;
  }

  // =========================================================================
  // Voice Input Controller (Web Speech API - Japanese)
  // =========================================================================
  function createVoiceController({ onTranscript, onStatusChange, onError }) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      return {
        supported: false,
        start: () => onError && onError('このブラウザは音声入力に対応していません（Chrome / Safari最新版のHTTPS環境でご利用ください）'),
        stop: () => {}
      };
    }

    let recognition = null;
    let active = false;

    return {
      supported: true,
      isActive: () => active,
      start() {
        if (active) return;
        recognition = new SpeechRec();
        recognition.lang = 'ja-JP';
        recognition.interimResults = true;
        recognition.continuous = true;

        let finalBuf = '';
        recognition.onstart = () => {
          active = true;
          onStatusChange && onStatusChange(true);
        };
        recognition.onresult = (ev) => {
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const tr = ev.results[i][0].transcript;
            if (ev.results[i].isFinal) finalBuf += tr;
            else interim += tr;
          }
          onTranscript && onTranscript(finalBuf, interim);
        };
        recognition.onerror = (ev) => {
          active = false;
          onStatusChange && onStatusChange(false);
          onError && onError(`音声認識エラー: ${ev.error}`);
        };
        recognition.onend = () => {
          active = false;
          onStatusChange && onStatusChange(false);
        };
        recognition.start();
      },
      stop() {
        if (recognition && active) {
          try { recognition.stop(); } catch (_) {}
        }
        active = false;
        onStatusChange && onStatusChange(false);
      }
    };
  }

  return {
    CLIENT_PRESETS,
    DEFAULT_CONSTRAINTS,
    FOLLOWUP_TEMPLATES,
    askFieldAI,
    compareDocuments,
    createVoiceController,
    callGemini
  };
})();
