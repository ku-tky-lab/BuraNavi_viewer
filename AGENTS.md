# AGENTS.md — BuraNavi Viewer (`v0.6.0`)

## 1. プロジェクト概要
- **プロジェクト名**: BuraNavi Viewer (`BuraNavi_viewer`)
- **バージョン**: `0.6.0`
- **目的**: ブラナビ（`BuraNavi_walknavi`）が書き出す **写真内包GPX（`urn:buranavi:gpx:v1`）** を読み込み、サーバー不要の静的Webアプリとして「ルート自動再生＋写真瞬間表示＋連動標高プロファイル」および「全行程詳細解析（METs運動量・高低差・階段換算・ラップ分析）」を提供する。
- **SDSD 運用モード**: `Standard`

## 2. 正本ドキュメント（ナビゲーションポインタ）
- **仕様正本（SSOT）**: `docs/spec_requirements.md`（`SPEC-001`〜`SPEC-007`、GPX契約、ユビキタス言語、ADR）
- **Wave・チケット台帳**: `docs/slices_tickets.md`（Phase 3 で作成）
- **監査証跡**: `.audit_review.md`（Append-Only・Git追跡必須）

## 3. 技術スタック・構成規約
- **実行形態**: 静的Webアプリ（バックエンド不要・ローカルブラウザおよび静的ホスティング両対応）
- **地図**: MapLibre GL JS（OpenStreetMap / 国土地理院 標準・淡色・航空写真）
- **言語・モジュール**: ES Modules（Vanilla JavaScript / HTML5 / CSS3）※ビルドツール不要でローカル即起動できる構成を基本とする
- **テスト**: Node.js 標準テストランナー（`node --test`）による純粋ロジック（GPXパーサー・標高/階段計算・METs計算・ラップ解析）の自動検証
- **言語規約**: UI・コメント・ドキュメントはすべて **日本語**。

## 4. 開発・品質ガードレール
1. **Contract-First**: GPX拡張スキーマ（`urn:buranavi:gpx:v1`）は `docs/spec_requirements.md` を正本とし、`BuraNavi_walknavi`（書き出し側）と完全一致させる。
2. **Deep Module ＆ Seam TDD**: 解析・パーサー・計算ロジックはDOMから分離した純粋関数モジュール（`src/core/`）に集約し、公開Seamに対してテストを書く。
3. **プライバシー保護**: 体重などの個人パラメータはGPXに埋め込まず、ビューアー画面上（および任意でブラウザ `localStorage`）のみで扱う。
4. **2ストライクルール**: 同一エラーが2回連続した場合は即停止し、原因仮説を整理して報告する。
