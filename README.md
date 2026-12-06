# teacher_schedule

講師予定・夏休み出勤登録の GitHub Pages 版です。

- 講師画面: `teacher_app.html`
- 管理者画面: `admin.html`
- 公開URL: <https://stepkobetsu-hub.github.io/teacher_schedule/teacher_app.html>

## 講師認証

講師は校舎・講師番号・誕生日4桁でログインします。誕生日はブラウザや
Supabase の講師テーブルへ保存せず、専用 Apps Script API が正式な
「給与明細2026-6- / 講師マスター」をサーバー側で照合します。

認証成功後は `teacher-login` Supabase Edge Function が講師コードを
`app_metadata` に固定した Supabase Auth セッションを発行します。
`teachers` と `availability` の RLS はこの改変不能な講師コードを使い、
本人のレコードだけを読み書き可能にします。

認証APIのApps ScriptプロジェクトID:
`1woGgT3Xm5MmPAjFyL9Oz2BvcBUN1Yxb5dtcbsibjROlHeU-Z67xY9oLO`

共有秘密は Apps Script の Script Properties と Supabase の private schema
だけに置き、GitHub Pages・リポジトリには保存しません。

## デプロイ対象

- `supabase/migrations/202608130001_teacher_code_auth.sql`
- `supabase/functions/teacher-login/index.ts`
- `teacher_auth_gas.gs`

## 管理者認証

管理者画面は同一 GitHub Pages origin に保存された `stepStaffAppAuth` の
`systemPortalSessionToken` を使用します。`admin-login` Edge Function が
STEPスタッフ共通認証APIの `verifySystemPortal` でトークンと最新権限を
サーバー側検証し、`app_metadata.schedule_admin` を持つSupabase Auth
セッションをメール送信なしで発行します。

管理者Magic Linkは使用しません。従来の許可メール判定はRLSの互換経路として
残し、STEP共通認証から発行された管理者セッションも同じRLSで許可します。

## 季節講習の管理者認証・再ログイン（2026-12-02）

- 夏期 `admin.html` と冬期 `winter_admin.html` は同一の再ログイン仕様を使用する。
- 有効なSTEP共通認証は再利用し、失効・未登録の場合は管理画面内のフォームから正式 `staffLogin` を呼ぶ。台帳への往復を必須にしない。
- 新しい共通トークンは `admin-login` の `verifySystemPortal` で検証し、権限2・3・4およびサーバー発行の `app_metadata.schedule_admin` を確認した場合のみ管理画面を表示する。パスワードを新たに端末保存しない。既存RLSを維持する。
- 春期は未作成。新規作成時は修正済みの管理画面の認証処理を引き継ぎ、春期専用の時間割・回答保存先を設定する。夏期・冬期の回答を流用しない。
- 公開前に未ログイン、期限切れ、正常ログイン、権限外、再読み込みの各ケースを確認する。

## 春期管理画面の専用アイコン

春期管理画面の新規作成時は、登録済みの `spring_admin_icon.svg` をファビコンとして使用する（`<link rel="icon" type="image/svg+xml" href="spring_admin_icon.svg">`）。

## 冬休みの生徒時間割の事前検証

`season_student_timetable_audit.gs` は書き込みなしで、時間割マスターと講習シートから作った候補を両校の全体時間割と比較する。対象人数、既存・候補コマ数、追加・削除・日時変更・科目変更、担当の再確認件数を実行ログに表示する。

1. 冬時間割の Apps Script プロジェクトで、既存の講師転記スクリプトに `season_student_timetable_plan.gs` と `season_student_timetable_audit.gs` を追加する。
2. スクリプト プロパティの `SEASON_STUDENT_MASTER_ID` に、正式な生徒マスターのスプレッドシート ID を登録する。
3. 両方のスプレッドシートにアクセスできるアカウントで、エディタから `auditWinter2026StudentTimetable` を実行し、実行ログを確認する。

在籍候補の列構成は `時間割マスタ` 2 行目の「生徒番号」「氏名」「学年」「教室」「標準コース」を用いる。個別シートの G3 を優先し、見出しの校舎・学年と在籍候補が一致することを確認する。

この検証は暫定ルールによる比較である。2026 年度冬期の通常授業のみの対象者、講習への参加区分、退塾の有効日および特別授業の確定ルールを照合するまで、候補コマを本番へ適用しない。

### 管理画面との接続（検証ブランチ）

- 既存の冬期 Apps Script プロジェクトに `season_student_timetable_write.gs` を追加し、更新した `winter_2026_timetable_transfer.gs` と読み取り用の2ファイルを同期する。高度な Google サービスの **Google Sheets API** を有効にする。
- `SEASON_STUDENT_MASTER_ID` は読み取り専用比較と共通。中学生はG3で識別した個別シートがあればそちらを優先し、なければ学年共通時間割を適用する。標準コースがプログラミングのみの生徒は通常授業を引き継ぐ。個別シートも共通時間割もない学年は既存授業を保持する。必要な場合は正本を照合した例外だけを `SEASON_STUDENT_WINTER_2026_RULES` に JSON で保存する。
- 生徒マスターの「☆マスタ」を生徒番号で照合し、B列が0または空欄の生徒は冬期の作成・変更対象から外す。確認画面の「作成対象外」欄に理由を掲載する。
- 更新・新規作成とも確認画面に差分、講師担当の再確認箇所、追加する行数を表示する。空き枠不足の場合は同じ日付内で2行単位の行を増やし、担当欄を2行結合する。追加行による行番号の変化を日別集計の直接参照・INDIRECT文字列の両方に反映する。休校・時間外や構造上安全な挿入が不可能な場合は警告する。
- 反映時は対象シートの非表示バックアップとセル値の更新を1回の Sheets API リクエストで行う。既存の結合、集計式、条件付き書式を使用する。期間外の既存授業、休校日、用途未確定のセルは保持する。講師担当は差分更新時に保持する。
- 既存 GAS のデプロイURLを維持して更新し、テスト用コピーで確認してから管理画面を公開する。現在の変更は検証ブランチにあり、本番URLは以前の処理を使っている。

### Apps Script API での同期

貼り付けに代えて、編集・公開を許可された Google アカウントの OAuth 接続から
`scripts/deploy-winter-apps-script.mjs` を実行できる。アクセストークンは実行環境の
`STEP_APPS_SCRIPT_ACCESS_TOKEN` に一時設定する。必要なスコープは
`https://www.googleapis.com/auth/script.projects` と
`https://www.googleapis.com/auth/script.deployments`。認証情報をチャットやリポジトリに保存しない。

1. `node scripts/deploy-winter-apps-script.mjs check` で対象プロジェクトと既存デプロイを確認する。
2. `node scripts/deploy-winter-apps-script.mjs stage` で生徒時間割のソースと Sheets サービスを同期する。既存のソースを読み取って必要な箇所だけに変更を加える。この操作で公開バージョンは切り替わらない。
3. テスト用ブックでの試験と Google 側の認可を行い、検証済みの Apps Script バージョンを指定して `node scripts/deploy-winter-apps-script.mjs publish <version>` を実行する。既存のデプロイ ID と公開 URL を引き継ぐ。

### 個別・学年共通シートの氏名自動表示

Apps Script エディタで `installWinterStudentNameAutofill` を一度実行し、Google が要求する権限を承認する。
G3に入力した生徒番号を生徒マスタの「☆マスタ」A列で照合し、E列の氏名をF4へ表示する。
G3を消すとF4も空欄になる。学年共通シートでも氏名を表示できる。
12月15日〜19日の自動作成・変更反映は、個別シートに記入した授業が対象。
