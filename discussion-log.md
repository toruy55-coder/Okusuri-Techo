# 検討ログ

このドキュメントは、本ツールの企画・設計段階での話し合いの記録です。実装の背景・決定理由を後から追えるように残しています。

## 1. 要望(初回)

- 個人だけで使う書類テストを作りたい。
- スマホで動かし、処方箋で発行されているQRコードを読み取って蓄積するだけのもの。
  - **第1弾**:スマホのみで完結(端末内保存)。
  - **第2弾**:蓄積したデータをどこかに保存し、どの媒体からでも見られるようにする。

## 2. 初回提案

- 方式:PWA(ホーム画面に追加して使うWebアプリ)。ストア審査不要・追加費用ゼロのため。
- QR読み取り:ブラウザのカメラ(`getUserMedia`)+ `jsQR` でリアルタイムデコード。
- データ形式:処方箋・お薬手帳のQRはJAHIS(保健医療福祉情報システム工業会)電子お薬手帳データ形式のテキストが想定されるが、薬局・システムにより差異の可能性があるため、
  - 生データ(テキスト)は必ず保存
  - JAHIS形式らしきものだけ軽くパースして表示、の2段構えとする方針。
- 保存先(第1弾):端末内IndexedDB。サーバ不要・オフライン動作。
- 第2弾の展望:クラウド(Firebase/Supabase等)へ同期、ログインして他端末からも閲覧。

## 3. 追加要望とその後の議論

ユーザーから以下の希望が出た:

- ホスティングはGitHub Pagesでよい。
- JAHIS形式のパースを実装する。
- データベースへの書き込みをしたい(第2弾を前倒し)。
- ログインはGoogleアカウント連携でよい。

→「この組み合わせでどの程度難しいか」を問われ、以下を提案。

### 提案2:Firebase(Auth + Firestore)+ GitHub Pages

- ホスティング:GitHub Pages(静的ファイルのみ、HTTPS標準対応でカメラAPIも問題なし)。
- ログイン:Firebase Authentication の Google プロバイダ(実装コスト低)。
- DB:Firestore。**オフライン永続化が標準機能**としてあるため、電波が悪い場所でスキャンしてもローカルキャッシュ→復帰時に自動同期される。
  - この特性により、当初「第1弾:端末内保存」「第2弾:クラウド同期」と分けていた段階を統合できる可能性がある、という気づきがあった。
- 注意点として共有した内容:
  - Firebaseの設定値(APIキー等)はクライアントJSに書くため、公開リポジトリだと誰でも見える。Firebaseの設計上は想定内(セキュリティはFirestoreの「セキュリティルール」で担保する)だが、気になるならリポジトリをprivateにする選択肢もある。
  - Firestoreセキュリティルールで「自分のuidと一致するデータしか読み書きできない」よう制限する必要がある。
  - Firebase無料枠(Sparkプラン)はクレジットカード登録不要。
- JAHIS解析の精度は実物QRサンプルでの検証が前提になる、という留保をつけた。

### データモデル案(Firestore)

```
users/{uid}/scans/{scanId}
  rawText:      string          # QRの生データ(必須。解析失敗時の保険)
  scannedAt:    timestamp
  parsed: {
    issuedAt:      string | null   # 調剤日等
    facilityName:  string | null   # 医療機関・薬局名
    medicines:     array | null    # 医薬品名・用法用量など
    parseStatus:   "ok" | "partial" | "failed"
  }
```

### ファイル構成案

```
Okusuri-Techo/
├── index.html
├── css/style.css
├── js/
│   ├── app.js
│   ├── auth.js
│   ├── scanner.js
│   ├── jahis-parser.js
│   ├── db.js
│   └── firebase-config.js
├── manifest.json
└── firestore.rules
```

### 実装ステップ案

1. (ユーザー側)Firebaseプロジェクト作成、Authentication(Google)有効化、Firestore作成
2. コード一式作成(Firebase設定はプレースホルダー)
3. GitHubリポジトリ作成・push・GitHub Pages有効化
4. Firebase Authenticationの「承認済みドメイン」に `<ユーザー名>.github.io` を追加
5. Firestoreセキュリティルール設定(自分のuid以外は読み書き不可)
6. 実機(スマホ)で通しテスト
7. JAHIS解析を実物サンプルで精度調整

## 4. Firebase vs Supabase の比較(ユーザーから質問)

ユーザーの知人でSupabaseを使っている人がいるとのことで、比較を依頼された。

**結論:このユースケースにはFirebaseを推奨。**

理由:
1. **オフライン対応が標準装備**:Firestoreは電波の悪い場所でも自動でローカルキャッシュ→復帰時に同期。Supabase(Postgres)は同等の仕組みが標準になく、自前でIndexedDB同期処理を書く必要がある。
2. **無料枠が個人利用向き**:Supabaseの無料プランは1週間アクセスがないとプロジェクトが一時停止し、再開操作が必要。「たまに使う個人用ツール」には不便。Firebaseの無料枠(Spark)にはこの制約がない。

Supabaseが向いているケース(今回は該当しない):SQLで複雑な集計をしたい、将来self-hostに移行したい、Googleへのロックインを避けたい場合。

## 5. 現時点の決定事項

- ホスティング:GitHub Pages
- 認証:Firebase Authentication(Google)
- DB:Firestore(Firebase)
- QR読み取り:カメラ + jsQR
- データ:生データ(JAHIS想定)を必ず保存し、パース結果は可能な範囲で付与
- 次のアクション:上記構成でのコード実装に着手(Firebase設定値はユーザーがプロジェクト作成後に用意)

## 6. 開発組織の見直し

「アプリ開発なのに本の執筆組織(book-with-ai-editorial-org)のメンバー構成をそのまま流用しているのはおかしいのでは」という指摘を受け、再検討した。

- book組織の4体構成(監査・執筆・懐疑読者・校正)は「同じ作業を何十回も繰り返す」(章ごとの執筆ループ)からこそ効果があるが、本プロジェクトはファイル数少・一回性の実装であり、規模に対して大げさだった。
- レビューと動作確認は、この環境に既にある `/code-review` `/verify` `/run` スキルで代替できるため、専用サブエージェントを自作しない。
- JAHIS形式の解析だけは、実物サンプルとの突き合わせを繰り返す性質の作業のため、`jahis-parser-specialist` サブエージェントとして維持する。
- 結果:常設組織はJAHIS解析専任の1体のみに縮小(`.claude/agents/jahis-parser-specialist.md`)。CLAUDE.mdもこれに合わせて書き直した。

## 7. Firebase vs Google Sheets+Apps Scriptの検討

ユーザーがGoogle Workspaceを保有しているため、Firebaseの代わりにGoogle Sheets+Apps Scriptを使う案も検討した。

- 利点:新規プロジェクト作成不要、データがスプレッドシートでそのまま見える
- 欠点:オフライン永続化が標準にない(自前実装が必要)、Apps ScriptのWebアプリはCORS周りに癖がある
- 結論:学習価値も考慮し、**Firebaseを採用**することで確定。Google Sheets案は不採用。

## 8. 実装フェーズへ

- Plan modeでの設計を経て、実装プラン(`/Users/t4mtb/.claude/plans/firebase-hashed-milner.md`)を承認済み。
- Firebaseプロジェクト「okusuri-techo-5c7a0」を作成し、ウェブアプリを登録、Google認証プロバイダを有効化(承認済みドメインの追加はGitHub Pagesデプロイ後に実施予定)。
- `firebaseConfig`の値を受領し、`js/firebase-config.js`への組み込みに着手。値そのものはこのログには記載しない(実際の値はソースコード側にのみ置く。CLAUDE.mdの方針に基づく)。
- 次のアクション:承認済み実装プランに沿って静的サイト一式(index.html / css / js各ファイル / manifest.json / firestore.rules)を実装する。
