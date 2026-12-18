/**
 * HIRO AI - Firebase & API 外部設定ファイル
 * ---------------------------------------------------------
 * 他のファイル（index.html / app.js 等）を変更せず、
 * このファイルのみ差し替えることでクラウド承認ゲート・
 * クロスデバイス同期・GeminiマルチモーダルAIを有効化できます。
 * ※アプリ内の管理者画面からも動的に上書き設定が可能です。
 */
window.HIRO_AI_CONFIG = {
  appName: "HIRO AI",
  appVersion: "4.3.0",
  brandOwner: "株式会社HIROes",

  // Firebase Realtime Database URL（例: "https://hiroai-xxxxx-default-rtdb.firebaseio.com"）
  // 未設定（空文字）の場合は端末ローカル＋同一ブラウザ内で完全動作します。
  firebaseDatabaseURL: "https://hiroai-b4278-default-rtdb.firebaseio.com",

  // 管理者（中井さん）初期PIN（ログイン後、管理画面から変更可能）
  defaultAdminPin: "HIRO2026",

  // 管理者用プリセットアカウント
  adminDisplayName: "中井 裕士（管理者）",

  // Gemini API デフォルト設定（各ユーザーまたは管理画面から設定可能）
  // 運用時はCloudflare WorkerプロキシURLを指定することも可能です
  geminiApiKey: "",
  geminiProxyUrl: "",
  geminiModel: "gemini-3.5-flash-lite",

  // 将来のネイティブアプリ化（Capacitor iOS/Android）用識別子
  nativeAppId: "jp.hiroes.hiroai"
};
