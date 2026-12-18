# HIRO AI（ヒーローAI）v1.0 完全版パッケージ

**株式会社HIROes — HIRO SERIES 統一ブランド（ネイビー `#0A1628` × ゴールド `#D4AF37` × ホワイト）**

現場状況対応マルチモーダルAI（第一軸）と、中井OS準拠の高精度自己分析プロファイリング＆コーチング（第二軸）を統合したクロスプラットフォーム対応Webアプリ（PWA）＆将来の iOS（App Store）/ Android ネイティブアプリ変換対応パッケージです。

---

## 1. 同梱ファイル構成（すべて単体ファイル構成）

| ファイル / フォルダ | 役割 |
| :--- | :--- |
| `index.html` | アプリ本体エントリーポイント（PWA・iOSメタタグ完備） |
| `styles.css` | HIROシリーズ統一デザイン・PC/タブレット/スマホ完全レスポンシブCSS |
| `app.js` | 承認ゲート認証・ID/PWログイン・クロスデバイス暗号化同期・管理者コンソール |
| `field-ai.js` | **第一軸**：現場マルチモーダルAI相談・音声入力・訂正指示書 vs 修正ファイル比較照合 |
| `file-parser.js` | **完全単体ファイル解析エンジン**（Excel `.xlsx`/`.xls`・Word `.docx`・PowerPoint `.pptx`・PDF・写真/図面） |
| `profile-engine.js` | **第二軸**：基本設定24項目・深層60問（軸見出し非表示）・逆転20問採点・建前矛盾検知・8アーキタイプ・理想像5択処方箋 |
| `crypto-privacy.js` | **Zero-Admin-Access 暗号化モジュール**（PBKDF2 + AES-256-GCM ＆ 管理者共有時の個人情報物理除外） |
| `firebase-config.js` | Firebase Realtime Database / Gemini API / 管理者初期PIN の独立設定ファイル |
| `firebase-rules.json` | Firebase Realtime Database 用セキュリティルール定義 |
| `manifest.json` / `sw.js` | PWA（ホーム画面追加・オフライン起動キャッシュ）構成 |
| `capacitor.config.json` / `package.json` | 将来の Apple App Store / Google Play ネイティブアプリ変換用（Capacitor 6） |
| `icons/` | HIROシリーズ統一アイコン（`icon.svg`, `icon-192.png`, `icon-512.png`, `icon-1024.png`, `apple-touch-icon.png`, `favicon.ico`） |

---

## 2. すぐにWeb公開する手順（GitHub Pages / Vercel / Firebase Hosting）

1. 本ZIPを解凍し、中身一式を GitHub リポジトリ（例：`HIROApp0617/hiroai`）のルートへアップロードします。
2. GitHub の **Settings → Pages → Branch: `main` / `/ (root)`** を保存すると数分で公開URL（`https://hiroapp0617.github.io/hiroai/`）が発行されます。
3. スマホ（Safari / Chrome）で公開URLを開き、「ホーム画面に追加」すると HIROシリーズ統一アイコンでアプリとして起動します。

---

## 3. 管理者承認ゲート＆全デバイス同期（Firebase連携）

1. Firebaseコンソールで Realtime Database を作成します。
2. `firebase-config.js` の `firebaseDatabaseURL` にデータベースURLを設定して上書きするか、管理者ログイン（初期PIN：`HIRO2026`）後の **👑 管理者コンソール → システム設定** からURLを入力して保存します。
3. Firebaseコンソールの「ルール」タブへ同梱の `firebase-rules.json` の内容を適用します。
4. 以後、利用者は初回に「📝 利用申請」からID・パスワード等を申請し、管理者（中井代表）が「✓ 承認」した瞬間から PC・スマホ・タブレットすべての端末で同じID・パスワードによるデータ引き継ぎログインが可能になります。

---

## 4. マルチモーダルAI（写真・図面・PDF・Office精密比較）の有効化

- ログイン後、画面の **⚙️ 設定・API** から **Gemini APIキー**（または自前 Cloudflare Worker のプロキシURL）を入力して保存すると、以下がフル稼働します：
  - 現場写真・図面・PDF・Excel・Word・PowerPointの中身を視覚＋テキストで理解する現場AI相談
  - 役所・発注者からの訂正指示ファイル vs 修正後提出ファイルの自動比較照合（✅反映済 / ⚠️一部不足 / ❌未対応・漏れ一覧表）
  - 中井OS 30日間個別コーチングロードマップ生成
- ※APIキー未設定でも、Excel/Word/PowerPoint/テキストのローカル解析＆差分照合・自己分析60問フル診断は完全動作します。

---

## 5. プライバシー保護・個人情報非共有設計（Zero-Admin-Access）

- **STEP 1（基本設定24項目：貯蓄・車・住まい・買い物・食生活・体型・家族構成等）および Q1〜Q60 の個別回答**は、ユーザー自身のパスワードから派生した鍵でブラウザ内にて **AES-256-GCM 暗号化**されて保存されます。
- 管理者（中井代表・経営陣）の画面・DB・APIからは一切閲覧・復号できません。
- 管理者へ共有されるのは、本人が明示的に同意ボタンを押した場合の「氏名・アーキタイプ・6軸傾向バランス数値・業務上の強み・適性ポジション・推奨育成方針」の抽象化サマリーのみです（個人属性は送信前に物理除外）。

---

## 6. 将来の Apple App Store / Google Play ネイティブアプリ化手順

本パッケージは **Capacitor** 構成を標準同梱しているため、Webコードを書き換えることなくネイティブアプリ化できます。

```bash
npm install
npm run cap:add:ios      # iOS (Xcodeプロジェクト生成)
npm run cap:add:android  # Android (Android Studioプロジェクト生成)
npm run cap:sync         # Web資産をネイティブ側へ同期
npm run cap:open:ios     # Xcodeを起動して TestFlight / App Store へ提出
```

App Store 提出用アイコン（透過なし 1024×1024px）は `icons/icon-1024.png` をそのまま使用できます。
