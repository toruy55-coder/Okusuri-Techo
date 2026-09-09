# Okusuri-Techo

処方箋・調剤明細の JAHIS 電子版お薬手帳 QR コードをスマホカメラで読み取り、クラウドに蓄積する個人用 PWA です。
GitHub Pages（静的サイト・ビルドなし）+ Firebase Authentication（Google）+ Firestore + ZXing + 自作 JAHIS パーサーで構成されています。

- 主要ファイル: `index.html`（エントリポイント）/ `js/`（app.js・scanner.js・jahis-parser.js・db.js ほか）/ `firestore.rules`
- 実行方法: GitHub Pages で公開して利用。ローカルで試すときは `run.command` をダブルクリック（`index.html` を直接開いても Firebase 認証と ES modules の都合で動かないため、必ず静的サーバー経由にする）
- 技術仕様は `spec.md`、経緯・決定事項は `discussion-log.md`、開発ルールは `CLAUDE.md` を参照。
- Firebase の設定値や医療情報の実データはコミットしないこと。
