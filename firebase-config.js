/**
 * HIRO AI Firebase 接続設定（GitHub公開安全版：シークレットAPIキー非掲載）
 * - Firebase Realtime Database URL のみでREST/クラウド同期が動作します
 * - 既に独自の firebase-config.js をお持ちの場合は、既存のものをそのまま残してご利用いただけます
 */
(function (global) {
  'use strict';
  const cfg = {
    databaseURL: 'https://hiroai-b4278-default-rtdb.firebaseio.com',
    projectId: 'hiroai-b4278',
    syncNamespace: 'hiro_ai_v5',
    // apiKey はGitHubのシークレット警告を避けるため空欄（REST同期モードで自動動作）
    apiKey: '',
  };
  global.HIRO_FIREBASE_CONFIG = cfg;
  global.firebaseConfig = cfg;
  global.FIREBASE_URL = cfg.databaseURL;
})(typeof window !== 'undefined' ? window : globalThis);
