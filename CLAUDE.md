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
- **修正をpushするたびに、`index.html`のログイン画面にある`<p class="app-version">`の番号(v1, v2, ...)を1つ上げる。** GitHub Pagesはファイル名が変わらないためキャッシュで「更新したのに変わって見えない」ことがあり、実機側で「今見ているのが最新版かどうか」を判断する唯一の目印になる。

## 開発の進め方の目安
1. メインが実装する(UI・スキャン画面・Firebase連携)。JAHIS解析部分は jahis-parser-specialist に任せる。
2. 実装後、`/code-review` でレビューする。
3. 指摘をメインが統合して直す。
4. `/verify` または `/run` で実機/ローカルでの動作確認をする。
5. 問題なければ完了。決定事項の変更があれば discussion-log.md に追記。
