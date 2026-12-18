/**
 * HIRO AI - マルチモーダル・ファイル解析エンジン (完全単体・外部依存ゼロ)
 * -------------------------------------------------------------------------
 * 対応形式:
 *  - 写真・図面画像 (.jpg, .jpeg, .png, .webp, .gif, .bmp) -> リサイズ最適化 + Base64マルチモーダル送信
 *  - PDF (.pdf) -> ネイティブPDF Base64送信（図面・赤字・スキャン読取対応）+ 簡易テキスト抽出
 *  - Excel (.xlsx, .xlsm, .csv, .xls) -> 自前ZIP解凍＋全シート構造化テキスト抽出
 *  - Word (.docx, .doc) -> 自前ZIP解凍＋段落・表・コメントテキスト抽出
 *  - PowerPoint (.pptx, .ppt) -> 自前ZIP解凍＋スライド順テキスト＆ノート抽出
 *  - テキスト (.txt, .md, .json) -> UTF-8 / Shift_JIS 自動判別読込
 */
window.HiroFileParser = (() => {
  const MAX_IMG_DIM = 1600;
  const MAX_PDF_BYTES = 18 * 1024 * 1024; // 18MB inline limit safety

  function getExt(name = '') {
    const idx = name.lastIndexOf('.');
    return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function bufToBase64(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const chunk = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  // =========================================================================
  // Lightweight Pure-JS ZIP Reader using browser native DecompressionStream
  // =========================================================================
  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('このブラウザはZIP解凍ストリームに対応していません');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }

  async function unzipEntries(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const td = new TextDecoder('utf-8');

    // Find End of Central Directory (EOCD: 0x06054b50)
    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error('有効なZIP/OOXML構造ではありません');

    const cdCount = view.getUint16(eocdOffset + 10, true);
    let offset = view.getUint32(eocdOffset + 16, true);
    const files = {};

    for (let i = 0; i < cdCount; i++) {
      if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break;
      const compression = view.getUint16(offset + 10, true);
      const compSize = view.getUint32(offset + 20, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localHeaderOffset = view.getUint32(offset + 42, true);
      const name = td.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/')) continue;
      // Only extract XML / rels files we need for text parsing
      if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;

      const lNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const rawData = bytes.subarray(dataStart, dataStart + compSize);

      try {
        if (compression === 0) {
          files[name] = td.decode(rawData);
        } else if (compression === 8) {
          const inflated = await inflateRaw(rawData);
          files[name] = td.decode(inflated);
        }
      } catch (e) {
        // Ignore individual unreadable entries
      }
    }
    return files;
  }

  function decodeXmlEntities(str) {
    return str
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
  }

  // =========================================================================
  // Word (.docx) Parser
  // =========================================================================
  async function parseDocx(arrayBuffer) {
    const entries = await unzipEntries(arrayBuffer);
    const parser = new DOMParser();
    const sections = [];

    const extractDocXml = (xmlStr, label) => {
      if (!xmlStr) return;
      const doc = parser.parseFromString(xmlStr, 'application/xml');
      const lines = [];
      const paras = doc.getElementsByTagNameNS('*', 'p');
      for (const p of paras) {
        const texts = p.getElementsByTagNameNS('*', 't');
        let line = '';
        for (const t of texts) line += t.textContent || '';
        const trimmed = line.trim();
        if (trimmed) lines.push(trimmed);
      }
      if (lines.length) sections.push(`【${label}】\n${lines.join('\n')}`);
    };

    extractDocXml(entries['word/document.xml'], 'Word本文・表');
    Object.keys(entries)
      .filter((k) => /^word\/comments\.xml$/.test(k))
      .forEach((k) => extractDocXml(entries[k], 'Wordコメント・指摘'));
    Object.keys(entries)
      .filter((k) => /^word\/header\d*\.xml$/.test(k))
      .forEach((k) => extractDocXml(entries[k], 'ヘッダー'));

    return sections.join('\n\n') || '(Word文書からテキストを抽出できませんでした)';
  }

  // =========================================================================
  // Excel (.xlsx / .xlsm) Parser
  // =========================================================================
  async function parseXlsx(arrayBuffer) {
    const entries = await unzipEntries(arrayBuffer);
    const parser = new DOMParser();

    // Shared strings
    const sharedStrings = [];
    if (entries['xl/sharedStrings.xml']) {
      const ssDoc = parser.parseFromString(entries['xl/sharedStrings.xml'], 'application/xml');
      const sis = ssDoc.getElementsByTagNameNS('*', 'si');
      for (const si of sis) {
        const ts = si.getElementsByTagNameNS('*', 't');
        let txt = '';
        for (const t of ts) txt += t.textContent || '';
        sharedStrings.push(txt);
      }
    }

    // Sheet names from workbook.xml
    const sheetNames = [];
    if (entries['xl/workbook.xml']) {
      const wbDoc = parser.parseFromString(entries['xl/workbook.xml'], 'application/xml');
      const sheets = wbDoc.getElementsByTagNameNS('*', 'sheet');
      for (const s of sheets) sheetNames.push(s.getAttribute('name') || `Sheet${sheetNames.length + 1}`);
    }

    const sheetFiles = Object.keys(entries)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
      .sort((a, b) => {
        const na = parseInt(a.match(/sheet(\d+)/)[1], 10);
        const nb = parseInt(b.match(/sheet(\d+)/)[1], 10);
        return na - nb;
      });

    const out = [];
    sheetFiles.forEach((sf, idx) => {
      const sName = sheetNames[idx] || `Sheet${idx + 1}`;
      const doc = parser.parseFromString(entries[sf], 'application/xml');
      const rows = doc.getElementsByTagNameNS('*', 'row');
      const rowLines = [];
      let rowCount = 0;

      for (const row of rows) {
        const cells = row.getElementsByTagNameNS('*', 'c');
        const vals = [];
        for (const c of cells) {
          const t = c.getAttribute('t');
          const vEl = c.getElementsByTagNameNS('*', 'v')[0];
          const isEl = c.getElementsByTagNameNS('*', 'is')[0];
          let val = '';
          if (t === 's' && vEl) {
            const siIdx = parseInt(vEl.textContent, 10);
            val = sharedStrings[siIdx] ?? '';
          } else if (t === 'inlineStr' && isEl) {
            val = isEl.textContent || '';
          } else if (vEl) {
            val = vEl.textContent || '';
          }
          val = val.replace(/\s+/g, ' ').trim();
          if (val !== '') vals.push(val);
        }
        if (vals.length > 0) {
          rowLines.push(vals.join(' | '));
          rowCount++;
          if (rowCount >= 400) {
            rowLines.push('... (行数上限400行で省略)');
            break;
          }
        }
      }
      if (rowLines.length) {
        out.push(`【シート: ${sName}】\n${rowLines.join('\n')}`);
      }
    });

    return out.join('\n\n') || '(Excelシートから値を抽出できませんでした)';
  }

  // =========================================================================
  // PowerPoint (.pptx) Parser
  // =========================================================================
  async function parsePptx(arrayBuffer) {
    const entries = await unzipEntries(arrayBuffer);
    const parser = new DOMParser();

    const slideFiles = Object.keys(entries)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
      .sort((a, b) => {
        const na = parseInt(a.match(/slide(\d+)/)[1], 10);
        const nb = parseInt(b.match(/slide(\d+)/)[1], 10);
        return na - nb;
      });

    const out = [];
    slideFiles.forEach((sf) => {
      const slideNum = sf.match(/slide(\d+)/)[1];
      const doc = parser.parseFromString(entries[sf], 'application/xml');
      const paras = doc.getElementsByTagNameNS('*', 'p');
      const lines = [];
      for (const p of paras) {
        const ts = p.getElementsByTagNameNS('*', 't');
        let line = '';
        for (const t of ts) line += t.textContent || '';
        const trimmed = line.trim();
        if (trimmed) lines.push(trimmed);
      }
      // Check slide notes
      const noteKey = `ppt/notesSlides/notesSlide${slideNum}.xml`;
      if (entries[noteKey]) {
        const nDoc = parser.parseFromString(entries[noteKey], 'application/xml');
        const nTs = nDoc.getElementsByTagNameNS('*', 't');
        let noteTxt = '';
        for (const t of nTs) noteTxt += (t.textContent || '') + ' ';
        noteTxt = noteTxt.trim();
        if (noteTxt && noteTxt !== slideNum) lines.push(`[ノート] ${noteTxt}`);
      }
      if (lines.length) {
        out.push(`【スライド ${slideNum}】\n${lines.join('\n')}`);
      }
    });

    return out.join('\n\n') || '(PowerPointスライドからテキストを抽出できませんでした)';
  }

  // =========================================================================
  // Image Resizer & Base64 Compressor (for Photos & Drawings)
  // =========================================================================
  function parseImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('画像形式のデコードに失敗しました'));
        img.onload = () => {
          let w = img.naturalWidth;
          let h = img.naturalHeight;
          if (w > MAX_IMG_DIM || h > MAX_IMG_DIM) {
            const scale = MAX_IMG_DIM / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          const base64 = dataUrl.split(',')[1];
          resolve({
            dataUrl,
            base64,
            mimeType: 'image/jpeg',
            width: w,
            height: h
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // =========================================================================
  // Basic Legacy Binary / PDF Text Extractor Fallback
  // =========================================================================
  function extractReadableAsciiAndUtf16(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const limit = Math.min(bytes.length, 2 * 1024 * 1024);
    let out = '';
    // Try UTF-8 text blocks (helpful for uncompressed PDF streams or CSV)
    try {
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, limit));
      const matches = decoded.match(/[\u3000-\u9FFF\uFF00-\uFFEFa-zA-Z0-9０-９\-_./:：()（）「」【】、。・\s]{6,}/g);
      if (matches) out = matches.slice(0, 120).join('\n');
    } catch (_) {}
    return out.trim().slice(0, 12000);
  }

  // =========================================================================
  // Main Entry Point: Parse Any Supported File
  // =========================================================================
  async function parseFile(file) {
    const ext = getExt(file.name);
    const baseItem = {
      id: 'f_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      name: file.name,
      ext,
      size: file.size,
      sizeLabel: formatSize(file.size),
      mimeType: file.type || 'application/octet-stream',
      kind: 'other',
      extractedText: '',
      inlineData: null, // { mimeType, data (base64) } for Gemini multimodal
      previewUrl: null,
      statusNote: ''
    };

    // 1. Photos / Drawings (Images)
    if (file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(ext)) {
      const imgData = await parseImageFile(file);
      baseItem.kind = 'image';
      baseItem.mimeType = imgData.mimeType;
      baseItem.previewUrl = imgData.dataUrl;
      baseItem.inlineData = { mimeType: imgData.mimeType, data: imgData.base64 };
      baseItem.statusNote = `画像読込済 (${imgData.width}×${imgData.height}px)`;
      return baseItem;
    }

    const buf = await file.arrayBuffer();

    // 2. PDF (Native Gemini PDF multimodal + lightweight text preview)
    if (ext === 'pdf' || file.type === 'application/pdf') {
      baseItem.kind = 'pdf';
      baseItem.mimeType = 'application/pdf';
      if (buf.byteLength <= MAX_PDF_BYTES) {
        baseItem.inlineData = { mimeType: 'application/pdf', data: bufToBase64(buf) };
        baseItem.statusNote = 'PDFネイティブ視覚解析対応（図面・表・赤字読取可）';
      } else {
        baseItem.statusNote = '大容量PDF（18MB超：テキスト抽出モード）';
      }
      baseItem.extractedText = extractReadableAsciiAndUtf16(buf);
      return baseItem;
    }

    // 3. Excel (.xlsx / .xlsm)
    if (['xlsx', 'xlsm'].includes(ext)) {
      baseItem.kind = 'excel';
      baseItem.extractedText = await parseXlsx(buf);
      baseItem.statusNote = `Excel解析済 (${baseItem.extractedText.length.toLocaleString()}文字抽出)`;
      return baseItem;
    }

    // 4. Word (.docx)
    if (ext === 'docx') {
      baseItem.kind = 'word';
      baseItem.extractedText = await parseDocx(buf);
      baseItem.statusNote = `Word解析済 (${baseItem.extractedText.length.toLocaleString()}文字抽出)`;
      return baseItem;
    }

    // 5. PowerPoint (.pptx)
    if (ext === 'pptx') {
      baseItem.kind = 'ppt';
      baseItem.extractedText = await parsePptx(buf);
      baseItem.statusNote = `PowerPoint解析済 (${baseItem.extractedText.length.toLocaleString()}文字抽出)`;
      return baseItem;
    }

    // 6. Legacy Office (.xls / .doc / .ppt)
    if (['xls', 'doc', 'ppt'].includes(ext)) {
      baseItem.kind = ext === 'xls' ? 'excel' : ext === 'doc' ? 'word' : 'ppt';
      baseItem.extractedText = extractReadableAsciiAndUtf16(buf);
      baseItem.statusNote = `旧Office形式(.${ext})テキスト抽出済（.xlsx/.docx/.pptxまたはPDF変換を推奨）`;
      return baseItem;
    }

    // 7. CSV / TXT / MD / JSON
    if (['txt', 'csv', 'md', 'json', 'log'].includes(ext) || file.type.startsWith('text/')) {
      baseItem.kind = 'text';
      let txt = '';
      try {
        txt = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch (_) {
        try {
          txt = new TextDecoder('shift_jis').decode(buf);
        } catch (__) {
          txt = new TextDecoder('utf-8').decode(buf);
        }
      }
      baseItem.extractedText = txt.slice(0, 30000);
      baseItem.statusNote = `テキスト読込済 (${baseItem.extractedText.length.toLocaleString()}文字)`;
      return baseItem;
    }

    baseItem.statusNote = '添付済（メタデータ参照）';
    return baseItem;
  }

  return {
    parseFile,
    formatSize
  };
})();
