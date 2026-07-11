# 仕様書:お薬手帳QR蓄積アプリ

個人利用の処方箋QR蓄積PWAの技術仕様書です。経緯・議論の記録は [discussion-log.md](discussion-log.md) を参照してください。このファイルは**別の生成AIがゼロから同じ実装を再現できること**を目的に、決定事項と仕組みだけを構造的にまとめています。

## 1. 概要

- 個人(単一ユーザー)が、処方箋・調剤明細に印刷されたJAHIS電子版お薬手帳QRコードをスマートフォンのカメラで読み取り、クラウドに蓄積して複数端末から閲覧できるようにするツール。
- ビルドステップなしの静的サイト。フレームワーク・バンドラーは使わない。

## 2. アーキテクチャ

| 要素 | 採用技術 | 理由 |
|---|---|---|
| ホスティング | GitHub Pages(静的ファイルのみ) | 無料・ビルド不要・HTTPS自動 |
| 認証 | Firebase Authentication(Googleプロバイダ) | 個人利用でGoogleアカウントと相性が良い |
| DB | Firestore(Firebase) | クライアントSDKに**オフライン永続化**が標準搭載されており、電波が悪い場所でも動作しオンライン復帰時に自動同期される |
| QRデコード | ZXing(`@zxing/library`, UMD版, CDN) | QRコード規格の構造的連接(後述)ヘッダーを取得できる。jsQRは取得不可のため不採用 |
| QR解析 | 自作パーサー(JAHIS電子版お薬手帳データフォーマット準拠) | 詳細は7章 |

Firebase JS SDKはv12系のモジュラーAPIを、CDN(`https://www.gstatic.com/firebasejs/<version>/...`)からESモジュールとしてimportする。npmやバンドラーは使わない。

## 3. ファイル構成

```
Okusuri-Techo/
├── index.html            # 3画面(login/scan/history)の骨組み。jsQRではなくZXingをCDNから読み込む
├── manifest.json         # PWA最小構成(アイコンなし)
├── firestore.rules       # Firestoreセキュリティルール(8章)
├── .nojekyll              # GitHub PagesでのJekyllビルドを無効化
├── css/
│   └── style.css
└── js/
    ├── firebase-config.js # Firebase初期化 + Firestoreオフラインキャッシュ設定(実値はユーザーがFirebaseコンソールから取得)
    ├── auth.js            # Google認証(5章)
    ├── scanner.js          # カメラ制御・ZXingデコード(6章)
    ├── jahis-parser.js     # JAHISテキスト解析(7章)
    ├── db.js               # Firestore読み書き
    └── app.js              # 画面状態制御・スキャン結果の集約(6章)
```

`index.html` は `js/app.js` のみを `<script type="module">` で読み込み、他のjsファイルはそこから相対importされる(9章のキャッシュ対策のクエリ文字列を除きビルド不要)。

## 4. データモデル(Firestore)

```
users/{uid}/scans/{scanId}
  rawText:      string                 # QRの生データ(結合済みの場合は結合後の全文)。解析成否に関わらず必ず保存
  scannedAt:    timestamp               # serverTimestamp()
  parsed: {
    issuedAt:      string | null        # "YYYY-MM-DD"(訪問日/調剤日)
    facilityName:  string | null        # 調剤を行った薬局名(レコード11)
    clinicName:    string | null        # 処方元の医療機関名(レコード51)
    medicines:     array | null         # [{ name, quantity, unit, caution, dosageText, days, daysUnit }]
    parseStatus:   "ok" | "partial" | "failed"
    segment:       { groupId, totalParts, partIndex } | null  # JAHIS 911レコード由来。現状未使用(12章参照)
  }
```

- `rawText` は解析の成否によらず必ず保存する(仕様不明・パース失敗でも生データは残す)。
- `parsed.medicines` は同一RP番号(処方単位)の201/291/301レコードをマージした配列。
- 履歴一覧の削除操作は誤操作防止のため2段階:1回目のタップで「本当に削除しますか？」に表示が変わり、その状態で再度タップすると実際に削除される(4秒操作が無ければ「削除」表示に自動で戻る)。

## 5. 認証仕様

- Firebase Authentication、Googleプロバイダのみ。
- **`signInWithPopup` を第一選択、`auth/popup-blocked` または `auth/operation-not-supported-in-this-environment` の場合のみ `signInWithRedirect` にフォールバックする。**
  - 理由:`signInWithRedirect` は認証ドメイン(`<project>.firebaseapp.com`)とアプリのドメイン(GitHub Pages)が別ドメインになるため、SafariのITP(トラッキング防止)がクロスドメインの状態受け渡しをブロックし、認証自体は成功してもアプリ側がログイン状態を検知できない不具合が実機で確認された。ポップアップ方式はこの問題を回避できる。
  - `signInWithRedirect` を使う場合は `getRedirectResult()` を起動時に呼び、エラーをコールバック登録可能にしておく(`onRedirectError`)。
- ログイン/リダイレクトのエラーは必ず画面に表示する(`try/catch` して握りつぶさない。過去に `signInWithRedirect` の戻り値を `return` し忘れ、エラーが完全に不可視になった実バグがあったため)。
- `onAuthStateChanged` を唯一の真実として画面切り替え(login⇄scan/history)を駆動する。
- Firebase Authenticationの「承認済みドメイン」に、デプロイ先のGitHub PagesドメインをFirebaseコンソールで追加する必要がある(`localhost` はデフォルトで承認済み)。

## 6. QRスキャン仕様

### 6.1 前提:jsQRではなくZXingを使う理由

処方箋QRは複数枚(実例では4枚)に分かれて印刷されることがある。QRコード規格(JIS X 0510)には**構造的連接(Structured Append、通称「コード連結機能」)**という、1つの論理データを複数の物理QRシンボルに分割する仕組みがある。各シンボルのヘッダー(データ本文とは別の制御情報)に以下が入る:

- 何枚目か(0-indexed)
- 全何枚か(0-indexed、+1して使う)
- パリティ値(同じ分割グループであることを確認するための値)

**jsQRはこのヘッダー情報を取得できず、分割された本文の断片だけを返す。** そのため先頭の`JAHISTC`ヘッダーが無い・途中から始まる不完全なテキストしか得られない。ZXing(`@zxing/library`)は `Result.getResultMetadata()` 経由で `ResultMetadataType.STRUCTURED_APPEND_SEQUENCE` / `STRUCTURED_APPEND_PARITY` を取得できるため、これを使う。

デコード後の変換式(`js/scanner.js`):
```js
const seq = md.get(ZXing.ResultMetadataType.STRUCTURED_APPEND_SEQUENCE);
const index = (seq >> 4) + 1;       // 何枚目(1-indexed)
const total = (seq & 0x0f) + 1;     // 全何枚
const parity = md.get(ZXing.ResultMetadataType.STRUCTURED_APPEND_PARITY);
```

### 6.2 カメラ制御(`startScanner`)

- `getUserMedia({ video: { facingMode: "environment" } })` で背面カメラを取得。
- `requestAnimationFrame` ループでvideo→canvasへ描画し、ZXingでデコードを試みる。**1枚読んだら止めるのではなく、回し続ける**(同じ内容の連続検出は呼び出し側で無視する)。
- **中央の正方形だけを検出対象にする**(video幅・高さの小さい方の60%、中央寄せでcrop)。複数QRが同時に画面に写っても、jsQR/ZXingは1フレームにつき1つしか検出できないため、検出範囲を絞らないと同じ1〜2枚ばかり検出され続ける実害が確認された。UI側にもこの範囲と一致するガイド枠(青い四角、CSSで`box-shadow`により枠外を暗くする)と「QRコードを1つずつ、枠の中に大きく写してください」という案内文を表示する。
- **等倍でデコード失敗した場合、1/2・1/3スケールに縮小して再試行する。** 実物の処方箋QR(4枚中1枚)で、高解像度のままではデコードできず縮小すると読めた個体が実際に確認されたため。
- デコード間隔は200ms(`lastDecodeAt`)で間引き、無駄な再デコードを避ける。

### 6.3 複数QR(構造的連接)の収集フロー(`js/app.js`)

- スキャン画面の状態は `saSession = { total, parity, parts: Map<index, text> }` で管理する。
- 構造的連接ヘッダー付きQRを検出した場合:
  1. 既存の `saSession` と `total`/`parity` が異なれば、別の書類とみなして収集をリセットする。
  2. 既に同じ `index` を collected 済みなら無視。
  3. 新規なら `parts` に追加し、進捗を表示:「QRコードは全部で{total}個です。読み取り済み: {収集済み番号}枚目(残り: {未収集番号}枚目)」。
  4. `parts.size === total` になったら、`index` 昇順に本文を**単純結合(区切り文字なし)**し、`parseJahisText` に渡して**1件として保存**する。
- 構造的連接ヘッダーが無い(単独)QRは、そのまま1件として即保存する(rawText完全一致による重複防止のみ行う)。

## 7. JAHISパース仕様(`js/jahis-parser.js`)

出典:JAHIS電子版お薬手帳データフォーマット仕様書 Ver.2.5(2024年3月、一般社団法人保健医療福祉情報システム工業会、https://www.jahis.jp/ で公開)。

- テキストは `CRLF`(または`CR`/`LF`)区切りの行の集まりで、各行は `レコード番号,フィールド1,フィールド2,...` というカンマ区切り。
- 先頭に `JAHISTCnn,出力区分` というバージョンレコードがあるのが仕様だが、**実データでは省略されているケースが確認された**ため、パーサーはこれを必須にしない(存在しなくても他のレコードを処理する)。

### 7.1 対応レコード

| レコード番号 | 名称 | 主なフィールド(番号順) | 用途 |
|---|---|---|---|
| 5 | 調剤等年月日レコード | 年月日, レコード作成者 | `issuedAt` |
| 11 | 調剤-医療機関等レコード | 医療機関等名称, 都道府県, 点数表, コード, 郵便番号, 住所, 電話番号, レコード作成者 | `facilityName`(薬局名) |
| 51 | 処方-医療機関レコード | 医療機関名称, 都道府県, 点数表, コード, レコード作成者 | `clinicName`(処方元の医療機関名。11とは別フィールドとして両方保持する) |
| 201 | 薬品レコード | **RP番号**, 薬品名称, 用量, 単位名, 薬品コード種別, 薬品コード, レコード作成者, ... | `medicines[].name/quantity/unit` |
| 291 | 薬品服用注意レコード | **RP番号**, 内容, レコード作成者 | `medicines[].caution` |
| 301 | 用法レコード | **RP番号**, 用法名称, 調剤数量, 調剤単位, 剤形コード, 用法コード種別, 用法コード, レコード作成者 | `medicines[].dosageText/days/daysUnit`(何日分か。例:`28`+`日分`) |
| 911 | 分割制御レコード | データ固有ID, 分割数, データ連番 | `segment`(レコード単位分割の場合。今回の実データでは未出現、12章参照) |

**201・291・301はいずれも先頭パラメータが「RP番号」であり、これをキーに同一薬剤の情報として1つの `medicines` 要素にマージする。**

### 7.2 日付変換

- 西暦8桁(`YYYYMMDD`)、または和暦7桁(元号記号+年2桁+月2桁+日2桁、例 `R080421`)を `YYYY-MM-DD` に変換する。
- 元号記号と起点西暦:`M`=1868, `T`=1912, `S`=1926, `H`=1989, `R`=2019。

### 7.3 parseStatusの決定則

- 認識できるレコードが1つも無ければ `"failed"`。
- `issuedAt` / `facilityName` / `medicines` の**すべて**が埋まれば `"ok"`。
- それ以外(一部だけ埋まった)は `"partial"`。
- 未確認の項目を推測で埋めない(`null`のままにする)。パース処理自体は例外を投げず、必ず`rawText`を保った状態でオブジェクトを返す。

## 8. Firestoreセキュリティルール

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/scans/{scanId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

「自分のuidのデータしか読み書きできない」を必須要件とする。緩める変更は理由を明記し必ず確認を取ること。

## 9. キャッシュ対策・バージョニング規約

GitHub Pagesはファイル名が変わらないため、pushしても実機のブラウザキャッシュにより古いJSが使われ続ける事故が実際に発生した。そのため:

- 修正をpushするたびに、バージョン番号(例:v9)を1つ上げ、**必ず次の2箇所を両方**更新する:
  1. `index.html` のログイン画面にある `<p class="app-version">` の表示文字列
  2. 全てのローカルモジュールimport/scriptタグに付けている `?v=N` クエリ文字列:
     `index.html` の `<script type="module" src="js/app.js?v=N">`、
     `app.js` が読む `./auth.js?v=N` `./scanner.js?v=N` `./jahis-parser.js?v=N` `./db.js?v=N`、
     `auth.js` と `db.js` が読む `./firebase-config.js?v=N`
- 表示だけ上げてクエリ文字列を上げ忘れると、ログイン画面は最新に見えるのに `js/app.js` 等の中身は古いキャッシュのまま、という事故が起きる(実際に発生済み)。

## 10. PWA設定

- `manifest.json`:`start_url`/`scope` は相対パス(`"./"`)。GitHub Pagesはプロジェクトサイト(`https://<user>.github.io/<repo>/`)として配信されるため、絶対パス`/`は不可。
- アイコンは現状未設定(個人利用の最小構成として省略)。
- Service Workerは導入していない(オフライン対応はFirestore SDK自体のキャッシュに委ねている)。

## 11. GitHub Pages上の注意点

- リポジトリ名がユーザー名と異なるため、プロジェクトサイトとして `https://<user>.github.io/<repo>/` 配下に配信される。相対パスを徹底する。
- macOS(APFS)は大文字小文字を区別しないが、GitHub Pagesは区別する。ファイル名・import文の大文字小文字は必ず一致させる。
- `.nojekyll` を置き、不要なJekyllビルドを避ける。
- `*.github.io` はHTTPS自動なので `getUserMedia` は問題なく動作する。

## 12. 既知の制約・今後の課題

- JAHIS仕様書に定義されている「911分割制御レコード」(レコード単位の分割)は、今回検証した実データでは使われておらず、代わりにQRコード規格の構造的連接(6章)が使われていた。`parsed.segment` フィールドと911の解析ロジックはコードとして残っているが、実際に使われる場面は今のところ確認できていない。
- JAHISパーサーは1薬局のシステムの実データでのみ検証済み。他システムでは項目の省略パターンやレコード順序が異なる可能性がある。
- 構造的連接の断片は「index昇順に単純結合」しているが、これは今回検証した実データ(結合すると正しいJAHISテキストになることを確認済み)に基づく実装であり、規格上のバイト列結合ルール(文字コード境界をまたぐケースなど)を完全に一般化したものではない。
