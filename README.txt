========================================================================
HIRO AI v5.9 本番最終完全版フルパッケージ（全16ファイル完全同梱・検証済）
========================================================================
【v5.9 今回の最重要修正（AQ. APIキー完全対応）】
1. APIキー送信方式を URL(?key=...) から公式HTTPヘッダー「x-goog-api-key」へ変更
   - Google AI Studio の新形式キー（AQ.〜）は、Gemini 3.x系で ?key= 送信すると
     401 UNAUTHENTICATED になる仕様のため、公式の x-goog-api-key ヘッダー送信へ完全対応。
2. Vertex AI Express Mode 自動フォールバック搭載
   - AQ.キーが Vertex AI Express Mode 用の場合も、自動で aiplatform.googleapis.com へ
     フォールバックして接続を試みます。
3. モデルラインナップを 2026年12月現行安定版へ刷新
   - gemini-3.8-flash（推奨）／ gemini-3.5-flash-lite ／ gemini-3.6-flash ／ gemini-4-hydrogen
   - 404時は自動フォールバック＋models.list動的探索を実行
4. エラー発生時に具体的な原因と日本語の対処手順をそのまま画面表示
5. 濃厚ゴールド調整済みの HIRO AI 統一アイコン5種＋全16ファイルを完全同梱
