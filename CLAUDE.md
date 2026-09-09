# CLAUDE.md(Okusuri-Techoプロジェクト)

このファイルは、本プロジェクト(処方箋QR蓄積PWA)の開発ルールです。

## このプロジェクトについて
個人利用の処方箋QR蓄積ツール。詳しい経緯・決定事項は必ず [discussion-log.md](discussion-log.md) を参照。
構成:GitHub Pages(静的PWA)+ Firebase Authentication(Google)+ Firestore + jsQR + JAHIS形式パーサー。

## 開発体制
このプロジェクトは一回性の小規模実装(ファイル数少・反復作業なし)のため、常設のサブエージェント組織は組まない。

- **実装**:メイン(自分)が直接行う。
- **JAHIS形式の解析だけは例外**:[jahis-parser-specialist](.claude/agents/jahis-parser-specialist.md) に担当させる。仕様調査と実物サンプルでの検証を繰り返す性質の作業のため、専門のサブエージェントとして残している。呼ぶ際は discussion-log.md のデータモデルと、対象サンプル・現在のパーサーの状態を都度渡す(記憶を持たないため)。
- **レビュー**:自作の専用エージェントは作らず、既存の `/code-review` スキルを使う。
- **動作確認**:自作の専用エージェントは作らず、既存の `/verify` `/run` スキルを使う。

## 必ず守ること
- 実装前に discussion-log.md を読み、決定済み事項(GitHub Pages / Firebase / JAHIS / Google認証)と矛盾しない。
- QRの生データ(`rawText`)は解析の成否によらず必ず保存する(データモデルはdiscussion-log.md参照)。
- Firebaseの設定値(APIキー等)や個人の医療情報をコミットログ・ドキュメントに実データのまま残さない。
- Firestoreセキュリティルールは「自分のuidのデータしか読み書きできない」を維持する。ここを緩める変更は必ず理由を明記して確認を取る。
- 新しい決定事項が出たら discussion-log.md に追記する。
- **修正をpushするたびに、バージョン番号(現在v11)を1つ上げ、2箇所を必ず両方更新する。**
  1. `index.html`のログイン画面にある`<p class="app-version">`の表示文字列
  2. 全てのローカルモジュールimport/scriptタグに付けている`?v=N`のクエリ文字列(`index.html`の`<script type="module" src="js/app.js?v=N">`、`app.js`が読む`./auth.js?v=N` `./scanner.js?v=N` `./jahis-parser.js?v=N` `./db.js?v=N` `./pdf-qr.js?v=N`、`scanner.js`と`pdf-qr.js`が読む`./qr-decode.js?v=N`、`auth.js`と`db.js`が読む`./firebase-config.js?v=N`)

  表示だけ上げてクエリ文字列を上げ忘れると、ログイン画面は最新に見えるのに`js/app.js`等の中身はブラウザキャッシュの古いままという事故が起きる(実際に一度発生した)。GitHub Pagesはファイル名が変わらずキャッシュされるため、この`?v=N`が唯一の強制キャッシュ回避手段。

## 開発の進め方の目安
1. メインが実装する(UI・スキャン画面・Firebase連携)。JAHIS解析部分は jahis-parser-specialist に任せる。
2. 実装後、`/code-review` でレビューする。
3. 指摘をメインが統合して直す。
4. `/verify` または `/run` で実機/ローカルでの動作確認をする。
5. 問題なければ完了。決定事項の変更があれば discussion-log.md に追記。
