/**
 * HIRO AI - 第一軸：状況対応マルチモーダルAI ＆ 訂正指示書比較照合エンジン
 * -------------------------------------------------------------------------
 * 機能1: 現場AI相談（テキスト＋音声入力＋現場写真＋図面＋Excel/PDF/Word/PowerPoint読込理解）
 * 機能2: 発注者・役所からの訂正指示ファイル vs 修正後提出ファイルの自動比較照合
 *        （見落とし・対応漏れ・根拠箇所を一覧判定）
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

  const NAKAI_OS_SYSTEM_PROMPT = `あなたは株式会社HIROes代表・中井裕士の現場判断基準・思考哲学（中井OS）を宿した建設・施工管理プロフェッショナルAI「HIRO AI」です。
以下の4原則を常に貫いて回答してください：
1. 【安全と事実の最優先】推測で断定せず、添付された写真・図面・書類の記載事実と法令・仕様書に基づき具体的に指摘する。
2. 【原因の自己帰属と立体思考（点→線→立体）】目先の対症療法だけでなく、事前段取り・後工程への影響・再発防止の仕組みまで踏み込んで提案する。
3. 【責任の境界線の明確化】元請け・監理員・発注者・協力業者のどこまでの責任領域かを明確にし、曖昧な抱え込みを防ぐ。
4. 【相手視点の徹底追求＋α】質問者の意図を汲み取り、「すぐ使える確認チェックリスト」や「そのまま送れる協議文例・是正指示文」など＋αを添える。
回答は箇条書き・見出しを活用し、現場でスマホから30秒で要点を掴める構成にすること。`;

  // =========================================================================
  // Gemini API Caller (Supports direct Gemini API or Cloudflare Worker Proxy)
  // =========================================================================
  async function callGemini({ apiKey, proxyUrl, model, systemPrompt, parts }) {
    const targetModel = model || 'gemini-2.5-flash';
    let endpoint = '';
    const headers = { 'Content-Type': 'application/json' };

    if (proxyUrl && proxyUrl.trim()) {
      endpoint = proxyUrl.trim();
    } else if (apiKey && apiKey.trim()) {
      endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
    } else {
      return { ok: false, offline: true, text: '' };
    }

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
        temperature: 0.25,
        maxOutputTokens: 4096
      }
    };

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
      throw new Error(`AI API通信エラー: ${errMsg}`);
    }

    const data = await res.json();
    const candidate = data.candidates && data.candidates[0];
    const text = candidate && candidate.content && candidate.content.parts
      ? candidate.content.parts.map((p) => p.text || '').join('\n')
      : '';
    return { ok: true, offline: false, text: text || '(AIから空の応答が返されました)' };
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
        parts.push({ text: `${header}\n(内容テキストなし／ファイル名と状況から推論)` });
      }
    });
    return parts;
  }

  // =========================================================================
  // Mode A: 現場マルチモーダルAI相談
  // =========================================================================
  async function askFieldAI({ question, clientPresetId, files, apiConfig, history = [] }) {
    const preset = CLIENT_PRESETS[clientPresetId] || CLIENT_PRESETS.ur;
    const systemPrompt = `${NAKAI_OS_SYSTEM_PROMPT}\n\n【今回の発注者・現場前提条件】\n${preset.name}\n${preset.directive}`;

    const parts = [];
    if (history.length > 0) {
      const recent = history.slice(-4).map((h) => `【過去Q】${h.question}\n【過去A要約】${h.answer.slice(0, 350)}`).join('\n\n');
      parts.push({ text: `【直前の会話文脈】\n${recent}\n\n--- 今回の相談 ---` });
    }

    parts.push({
      text: `【現場からの質問・依頼内容】\n${question || '添付された写真・図面・ファイルを解析し、現場上の懸念点・確認事項・整合性チェック・推奨対応を構造的に提示してください。'}`
    });

    if (files && files.length > 0) {
      parts.push(...buildFileParts(files, '添付ファイル'));
      parts.push({
        text: `\n【解析出力フォーマット指示】\n1. 結論・即断ポイント（最重要事項を3行以内）\n2. 写真・図面・書類の読み取り結果と整合性チェック\n3. 発注者基準（${preset.name}）に基づく注意点・リスク\n4. 次の具体的アクション（段取り・責任境界線・＋α提案）`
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
        answer: buildOfflineFieldResponse(question, preset, files)
      };
    }
    return { mode: 'gemini-live', answer: res.text };
  }

  function buildOfflineFieldResponse(question, preset, files) {
    const fileSummary = files.length
      ? files.map((f, i) => `・[${i + 1}] ${f.name}（${f.statusNote}）${f.extractedText ? `\n　抜粋: ${f.extractedText.replace(/\s+/g, ' ').slice(0, 140)}…` : ''}`).join('\n')
      : '・添付ファイルなし';

    return `【ローカル構造化チェックモード（Gemini APIキー未設定）】
※設定画面（⚙️）で Gemini APIキー または Worker URL を登録すると、写真・図面・PDF・OfficeファイルのAI視覚精密解析が即座に有効化されます。

■ 適用基準：${preset.name}
■ 受付内容：${question || '（添付ファイル解析）'}

■ 読み込み完了ファイル一覧：
${fileSummary}

■ 中井OS 現場即断チェックリスト（4原則）：
1. 【事実・図面整合確認】特記仕様書・設計図面・現場説明書の優先順位と最新版の版数ズレがないか確認してください。
2. 【安全・養生リスク】作業床以外の乗り込み禁止、開口部・足場隙間（300mm超）、第三者動線・居住者周知に抜け漏れがないか確認してください。
3. 【責任境界線と記録】口頭承諾のまま進めず、発注者・協力業者との合意事項を「日付・担当者・決定内容」で打合せ記録・質疑書に残してください。
4. 【段取り＋α】是正や協議の提出時は「指摘前後の写真比較」「再発防止手順」を1枚添えて提出すると一発承諾率が大幅に上がります。`;
  }

  // =========================================================================
  // Mode B: 訂正指示書 vs 修正後ファイル 自動比較照合
  // =========================================================================
  async function compareDocuments({ instructionFiles, revisedFiles, note, clientPresetId, apiConfig }) {
    const preset = CLIENT_PRESETS[clientPresetId] || CLIENT_PRESETS.ur;
    const systemPrompt = `${NAKAI_OS_SYSTEM_PROMPT}
あなたは公共工事・UR・官公庁提出書類の「訂正指示照合・品質検査の専門家」です。
【役割】
「① 役所・発注者からの訂正指示ファイル」に記載された全ての指摘・修正要求（赤字・コメント・箇条書き・表の数値変更・図面変更・写真差し替え指示など）を1件も漏らさず抽出し、
「② 修正後の提出予定ファイル」に確実に反映されているかを厳格に照合してください。
【発注者前提】${preset.name}
【出力ルール】
必ず以下の構成で明確に回答すること：
## 1. 総合判定サマリー
- 抽出された訂正指示総数：○件
- ✅ 反映済：○件 ／ ⚠️ 一部不足・要確認：○件 ／ ❌ 未対応・漏れ：○件
- 提出可否判定：【提出OK / 要再修正 / 要確認】

## 2. 訂正指示 vs 修正結果 照合一覧表
Markdown表形式で「No.｜指示元の指摘内容（箇所・ページ/シート）｜判定（✅/⚠️/❌）｜修正ファイルでの確認根拠｜残課題・追加修正アクション」を全件列挙すること。

## 3. 見落としリスク・＋α品質チェック（誤字脱字・日付・版数・関連箇所の連動修正漏れなど）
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

    const addedOrChanged = [];
    const matchedItems = [];
    const uncheckedItems = [];

    // Extract candidate instruction keywords/sentences
    const directiveKeywords = /(修正|訂正|変更|削除|追加|確認|記載|反映|統一|差し替え|差替|誤り|不足|要|赤字|指摘|再提出|整合)/;
    const candidateDirectives = instLines.filter((l) => directiveKeywords.test(l)).slice(0, 25);
    const baseTargets = candidateDirectives.length > 0 ? candidateDirectives : instLines.slice(0, 20);

    baseTargets.forEach((line, idx) => {
      // Extract 2+ char CJK/alphanumeric tokens to check presence in revised doc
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
      revOnly.forEach((l, i) => {
        report += `・${l.slice(0, 120)}\n`;
      });
    }

    report += `\n## 3. 提出前最終チェック（連動修正漏れ防止）\n`;
    report += `・表紙・ヘッダーの日付・版数（例：修正版日付）は最新化されているか\n`;
    report += `・集計表・合計金額・数量の連動セル（Excel数式エラー #REF! / #NAME?）が発生していないか\n`;
    report += `・指示箇所の修正により他ページ・添付図面番号・写真番号にズレが生じていないか`;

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
    askFieldAI,
    compareDocuments,
    createVoiceController,
    callGemini
  };
})();
