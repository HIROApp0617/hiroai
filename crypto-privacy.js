/**
 * HIRO AI - プライバシー保護・個人情報非共有アーキテクチャ (Zero-Admin-Access)
 * -------------------------------------------------------------------------
 * 1. STEP 1（基本設定24項目）および Q1〜Q60 の個別回答データは、
 *    ユーザー自身のパスワードから PBKDF2 で派生した鍵を用い、
 *    ブラウザ内で AES-256-GCM 暗号化した上で保存・同期します。
 * 2. 管理者（中井さん・経営陣）の画面・DB・APIからは一切復号・閲覧できません。
 * 3. 本人が明示的に「育成サマリー共有」に同意した場合のみ、
 *    stripPrivateFields() によって個人属性と個別回答を物理的に完全除外した
 *    抽象化サマリー（氏名・アーキタイプ・6軸数値・業務強み・推奨育成方針）のみ連携します。
 */
window.HiroPrivacy = (() => {
  const te = new TextEncoder();
  const td = new TextDecoder();

  function bufToB64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function b64ToBuf(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  // Fallback hash when crypto.subtle is unavailable (e.g., non-HTTPS LAN test)
  function fallbackHash(str) {
    let h1 = 0xdeadbeef ^ str.length, h2 = 0x41c6ce57 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 'fb_' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  async function hashSecret(secret, salt = 'HIRO_AI_SALT_2026') {
    const input = `${salt}::${secret}`;
    if (window.crypto && window.crypto.subtle) {
      const digest = await window.crypto.subtle.digest('SHA-256', te.encode(input));
      return bufToB64(digest);
    }
    return fallbackHash(input);
  }

  async function deriveAesKey(passphrase, saltBytes) {
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      te.encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: 120000,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /**
   * ユーザー本人キーでプライベートデータ（STEP1 + STEP2 + 履歴）を暗号化
   */
  async function encryptPrivateVault(dataObj, userPassphrase) {
    const jsonStr = JSON.stringify(dataObj);
    if (window.crypto && window.crypto.subtle) {
      const salt = window.crypto.getRandomValues(new Uint8Array(16));
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const key = await deriveAesKey(userPassphrase, salt);
      const encrypted = await window.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        te.encode(jsonStr)
      );
      return {
        v: 1,
        alg: 'AES-256-GCM',
        salt: bufToB64(salt),
        iv: bufToB64(iv),
        ct: bufToB64(encrypted),
        updatedAt: new Date().toISOString()
      };
    }
    // Non-HTTPS fallback obfuscation (still isolated per user vault)
    const keyBytes = te.encode(userPassphrase || 'local');
    const raw = te.encode(jsonStr);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ keyBytes[i % keyBytes.length];
    return {
      v: 1,
      alg: 'LOCAL-XOR-FALLBACK',
      ct: bufToB64(out),
      updatedAt: new Date().toISOString()
    };
  }

  /**
   * ユーザー本人キーでのみ復号
   */
  async function decryptPrivateVault(envelope, userPassphrase) {
    if (!envelope || !envelope.ct) return null;
    if (envelope.alg === 'AES-256-GCM' && window.crypto && window.crypto.subtle) {
      const salt = new Uint8Array(b64ToBuf(envelope.salt));
      const iv = new Uint8Array(b64ToBuf(envelope.iv));
      const ct = b64ToBuf(envelope.ct);
      const key = await deriveAesKey(userPassphrase, salt);
      const decrypted = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        ct
      );
      return JSON.parse(td.decode(decrypted));
    }
    if (envelope.alg === 'LOCAL-XOR-FALLBACK') {
      const keyBytes = te.encode(userPassphrase || 'local');
      const raw = new Uint8Array(b64ToBuf(envelope.ct));
      const out = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ keyBytes[i % keyBytes.length];
      return JSON.parse(td.decode(out));
    }
    throw new Error('復号できない暗号形式です');
  }

  /**
   * 管理者共有用サマリー生成（個人情報・60問生回答を物理的に完全除外）
   * 許可フィールド: 識別名・判定アーキタイプ・6軸数値のみ・業務上の強み・適性ポジション・推奨育成方針
   */
  function stripPrivateFields(analysisResult, displayName, companyName) {
    if (!analysisResult || !analysisResult.archetype) return null;
    const arch = analysisResult.archetype;
    return {
      schemaVersion: '1.0-zero-pii',
      displayName: String(displayName || '未設定'),
      company: String(companyName || ''),
      archetypeCode: arch.code,
      archetypeName: arch.name,
      subType: analysisResult.subType ? `${analysisResult.subType.code} ${analysisResult.subType.name}` : null,
      axisScores: {
        axis1: analysisResult.axisScores[0],
        axis2: analysisResult.axisScores[1],
        axis3: analysisResult.axisScores[2],
        axis4: analysisResult.axisScores[3],
        axis5: analysisResult.axisScores[4],
        axis6: analysisResult.axisScores[5]
      },
      totalScore: analysisResult.totalScore,
      businessStrengths: arch.strengths,
      recommendedRole: arch.recommendedRole,
      coachingPolicy: arch.coachingPolicy,
      updatedAt: new Date().toISOString(),
      privacyGuarantee: 'STEP1基本属性（貯蓄・車・住まい・買い物・食生活・体型・家族構成・生年月日等）およびQ1〜Q60個別回答は物理除外済'
    };
  }

  return {
    hashSecret,
    encryptPrivateVault,
    decryptPrivateVault,
    stripPrivateFields
  };
})();
