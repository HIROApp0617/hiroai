# HIRO AI（ヒーローAI）v4.5 最終統合版パッケージ

**株式会社HIROes — HIRO SERIES 統一ブランド（ダークネイビー `#0A1628` × メタリックゴールド `#D4AF37` × クリームホワイト）**

従来の `v3` の全機能（承認ゲート認証・AES-256-GCM暗号化同期・Office/PDF/写真マルチモーダル解析・訂正指示書自動比較・基本設定24項目＆深層60問自己分析・Capacitorネイティブ対応）を **100% そのまま継承（既存暗号化データ完全互換）** しつつ、**「検索のGoogle先生 → 実行部隊としてのAI」哲学・第三軸（信用度判定＆7ゲート検印＆失敗挽回型化・初心者3週間＆ROI診断）・HIROシリーズ統一新アイコン**を完全統合した最新アップグレード版です。

---

## 1. v4.5 主なアップグレード内容

1. **HIROシリーズ統一 新アイコン一式へ完全刷新**
   - HIROtasuku / HIROcard / HIROtalk / HIROcamera / HIROcook / HIRObill と同じダークネイビー背景・二重ゴールド枠・クリーム＆ゴールド立体モチーフ・下部「HIRO / ライン / AI」デザインへ統一（App Store 提出用 `1024×1024px` 含む全6ファイル）。
2. **第一軸（現場AI ＆ 訂正照合）の「実行部隊モード」強化**
   - システムプロンプトを「AI＝超高速な実行部隊（部下）／人間＝最終責任を負う指揮官」へ全面刷新。
   - **中井OS 必須制約スイッチ4種**（資料外推測禁止／頁・図番・条文の根拠明記／AIからの逆質問3点強制／単位・税込税抜・別途工事境界の厳格化）を追加。
   - 1回で終わらせない**「壁打ち追撃ボタン4種」**（根拠追及・付帯抜け炙り出し・現場目線の引き算・相手視点＋α調整）＆検証画面へのワンタップ連携を追加。
3. **第三軸（新設 `commander-os.js`）：信用度判定・7ゲート検印・失敗挽回型化**
   - **信用度ランク（Rank S〜C）判定** ＆ 即信用度ゼロ判定の**3大NGサイン診断**（差し戻しプロンプト自動生成＆現場AIへワンタップ再投入）。
   - 外部提出・現場指示前の**「最終点検 7つのゲート」監督者最終検印ログ**（暗号化Vaultへ自動保存＆証跡コピー）。
   - **失敗からの挽回4ステップ**（検知→自己帰属→軌道修正→組織プロンプト資産へ昇格）＆ 建設6大業務の黄金テンプレート標準装備。
4. **第三軸（新設ガイド）：初心者3週間ステップ・無料/有料ROI診断・中井OS哲学**
   - 推奨ツールを Google Gemini 1本に絞る**3週間9項目進捗チェック**（暗号化Vault保存）＆ 職種別「そのまま使える声かけ例」。
   - **無料プランで十分いける範囲** ＋ **有料版切り替え4合図診断** ＋ **ROI（投資対効果）リアルタイムシミュレーター**。

---

## 2. 同梱ファイル一覧（全21ファイル）

| ファイル / フォルダ | 役割 |
| :--- | :--- |
| `index.html` | アプリ本体エントリーポイント（第一軸・第二軸・第三軸統合／PWA・iOSメタタグ完備） |
| `styles.css` | HIROシリーズ統一デザイン・PC/タブレット/スマホ完全レスポンシブCSS |
| `app.js` | 承認ゲート認証・ID/PWログイン・クロスデバイス暗号化同期・管理者コンソール・全体制御 |
| `field-ai.js` | **第一軸**：実行部隊マルチモーダル現場AI・4制約スイッチ・壁打ち追撃4種・訂正指示書比較照合 |
| `file-parser.js` | **完全単体ファイル解析エンジン**（Excel `.xlsx`/`.xls`・Word `.docx`・PowerPoint `.pptx`・PDF・写真/図面） |
| `profile-engine.js` | **第二軸**：基本設定24項目・深層60問（軸見出し非表示）・逆転20問採点・建前矛盾検知・8アーキタイプ・理想像5択処方箋 |
| `commander-os.js` | **第三軸（v4.5新設）**：信用度S〜C・3大NGサイン・7ゲート検印・失敗挽回型・組織プロンプト庫・導入3週間・ROIシミュレーター |
| `crypto-privacy.js` | **Zero-Admin-Access 暗号化モジュール**（PBKDF2 + AES-256-GCM ＆ 管理者共有時の個人情報物理除外） |
| `firebase-config.js` | Firebase Realtime Database / Gemini API / 管理者初期PIN の独立設定ファイル |
| `firebase-rules.json` | Firebase Realtime Database 用セキュリティルール定義 |
| `manifest.json` / `sw.js` | PWA（ホーム画面追加・オフライン起動キャッシュ `hiro-ai-v4.5.0`）構成 |
| `capacitor.config.json` / `package.json` | 将来の Apple App Store / Google Play ネイティブアプリ変換用（Capacitor 6） |
| ルート直下アイコン群（サブフォルダ廃止・スマホアップロード完全対応） | HIROシリーズ統一 新アイコン一式（`icon.svg`, `icon-192.png`, `icon-512.png`, `icon-1024.png`, `apple-touch-icon.png`, `favicon.ico`） |

---

## 3. GitHub Pages 公開・上書きアップデート手順

1. 本ZIPを展開し、中身一式を GitHub リポジトリ（例：`HIROApp0617/hiroai`）のルートへアップロードします。
   - ※すでに `firebase-config.js` に本番URLを設定済みの場合は、`firebase-config.js` のみ既存のまま残して他ファイルを上書きすれば設定を維持できます。
2. 既存ユーザーの暗号化データ（`privateVaults`）は完全後方互換のため、そのままログインするだけで第三軸データが自動拡張されます。
3. スマホで開いて古いキャッシュが残る場合は、一度再読み込みすると Service Worker（`hiro-ai-v4.5.0`）と新アイコンへ切り替わります。

---

## 4. 将来の Apple App Store / Google Play ネイティブアプリ化手順

```bash
npm install
npm run cap:add:ios      # iOS (Xcodeプロジェクト生成)
npm run cap:add:android  # Android (Android Studioプロジェクト生成)
npm run cap:sync         # Web資産をネイティブ側へ同期
npm run cap:open:ios     # Xcodeを起動して TestFlight / App Store へ提出
```

App Store 提出用アイコン（透過なし 1024×1024px）は `icon-1024.png` をそのまま使用できます。
