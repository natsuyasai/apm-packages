# devworkflow とは（人間向け説明）

> AI 向けの定義は [SKILL.md](SKILL.md)。このファイルは「何ができるか・どう導入するか・構成」を人間向けに説明する。

多フェーズの開発作業を、**順番を飛ばさず・読むべき知識を読み飛ばさず・実行結果を根拠に完了させる**オーケストレーター。

「要求 → 設計 → 実装 → 検証」のような開発フローを YAML で定義しておくと、AI（メインエージェント）がそのフローに沿って作業を進める。
各フェーズの区切り（ゲート）では、スクリプトが「前の作業が本当に終わっているか」「読むべき知識を読んだか」「検証コマンドが合格したか」
「作った人とは別の checker が確かめたか」「成果物が承認されたか」を機械的に検証し、未充足なら次へ進めない。

> 設計の根拠は、ハーネスエンジニアリング（Learn Harness Engineering の講義 1〜14）。各部品が防ぐ失敗との対応は
> `references/harness-principles.md`、不足点の洗い出しと改善の記録は `harness-gap-analysis.md`。

## なぜ必要か

| ありがちな問題 | devworkflow の対応 |
|----------------|--------------------|
| AI がフェーズや手順を飛ばす | ゲートが遷移順序・完了記録を検証し、未充足をブロック |
| 読むべき手順書を読み飛ばす | 知識を段階順にロードさせ、読んだことを見出し照合で機械確認 |
| 知識を一度に読んでコンテキストを圧迫 | フェーズ単位の遅延ロード。今やるフェーズの知識だけ読む |
| 作りかけ・未承認で次へ進む | 成果物の実在＋承認記録を検証 |
| 「できた」と早すぎる完了宣言（検証ギャップ） | `verify`（検証コマンド）を**ハーネスが実行**して合格証拠を記録。`complete` は証拠なしでは通らない |
| 作った本人が自分の出来を甘く評価する | `checker`（別の agents 名）の独立レビュー判定を要求 |
| 複数の作業を同時に始めて全部が中途半端 | 作業項目は「振る舞い＋検証＋状態」の三つ組、同時 active は 1 件（WIP=1）、passing は検証合格のみ |
| 終了時にビルド・テストが壊れたまま・取り残しが散らかる | `clean_state`（ビルド・テスト・起動経路・禁止パターン）を `finish` が検証 |
| セッションが切れると「なぜ」と「次の一手」が失われる | `decide`（決定ログ）・`handoff`（自動生成の引き継ぎ）・`resume`（再開表示） |
| ブロックされても何を直せばよいか分からない | ブロックに「対処」（実行すべきコマンド・直し方）を併記 |

## 重要な前提

**YAML を自動実行するエンジンは存在しない。** フローを実際に動かすのは AI（メインエージェント）。
YAML は AI が毎回参照する「設計図」であり、同時に検証スクリプトの入力でもある。
だから「AI が従いやすい設計図」と「機械が検証できる構造」を兼ねている。

### 汎用物と固有物の分離

- スキル本体（`devworkflow/` 直下）は**完全にプロジェクト非依存**。プロジェクト名・ビルドコマンド・フレームワーク名を一切含まない。
  - フロー制御・横断作法の正本は本体の `references/`（`flow-control.md` / `cross-cutting-rules.md`）。状態ファイル・ゲート・confirm-read・遅延ロード・終端・メイン/サブ委譲の原則・ステップ省略禁止・対話ルールといった「どのワークフローでも共通の仕組み」をここに集約し、`SKILL.md` から必読参照する。
  - プロジェクト固有物はすべて `workflows/<ワークフロー名>/`（`devworkflow.yaml` と `knowledge/**`）に閉じる。各ワークフローの `knowledge/**` には references の内容を重複させず、そのワークフロー固有の作法（使用コマンド・成果物名・レビュー観点など）のみを置く。

## 導入と使い方（新規フローの作成手順）

想定する手順は次の 4 ステップ。

```text
STEP1 スキルを対象ワークスペースに配置
  → STEP2 スキル情報を AI に読ませる
  → STEP3 作りたいフローを AI に伝え、対話でワークフローを作成
  → STEP4 一度動かしてみる ──問題が出た？── Yes → issue.md に記録 → issue.md を元に AI がワークフロー修正 → STEP4 へ戻る
                                          └ No  → 運用開始
```

### STEP1. スキルを配置する

devworkflow スキル一式（スキルディレクトリ丸ごと）を、対象ワークスペースのスキル配置場所にコピーする。
スキル本体は完全にプロジェクト非依存なので、フォルダをコピーするだけで持ち込める。
`references/` ・ `scripts/` ・ `workflows/schema/` ・ `workflows/_template/` ・ `workflows/authoring-guide.md` は汎用物として同梱される。
プロジェクト固有の中身（`workflows/<名>/`）は後で作る（STEP3）。

スクリプトは Node.js 製（`js-yaml` / `ajv` に依存）。配置先で一度だけ依存を入れる:

```powershell
cd <スキルのディレクトリ>
npm install
```

### STEP2. スキルの情報を AI に読ませる

AI に devworkflow スキルを読み込ませる。これで AI が「ワークフローの作り方・動かし方」を把握した状態になる。
このとき AI には、スキル内の作成ガイド（`workflows/authoring-guide.md`）とスターター（`workflows/_template/`）、およびフロー制御の正本
（`references/flow-control.md` / `references/cross-cutting-rules.md`）を参照させると、ゼロからの作成がスムーズ。

### STEP3. 作りたいフローを伝えて、対話でワークフローを作ってもらう

自分のワークスペースで回したい開発フローの概要を AI に伝える。例:

> 「要求整理 → 設計レビュー → 実装 → テスト の 4 フェーズで回したい。実装はサブエージェントに任せたい。ビルドは `npm run build`、テストは `npm test`。」

AI は `_template`（setup → spec → impl の汎用骨格）を `workflows/<新名>/` にコピーして土台にし、次を自分のプロジェクト向けに書き換えていく。
雛形の検証コマンドは `<ビルドコマンド>` のようなプレースホルダーになっていて、**実コマンドに置換するまで `verify` は実行を拒否する**。
曖昧な点は AI が質問で掘り下げるので、対話で詰める（`_template` 自体は編集しない）。

- `devworkflow.yaml` の `name` / フェーズ・ステップ構成 / 担当エージェント / 検証コマンド（`verify`・`clean_state`）/ レビューする人（`checker`）
- `knowledge/**/*.md` の各フェーズの作法・判断基準（プロジェクト固有の規約はここに書く）
- 委譲先エージェント（専用エージェント or 既定サブエージェント）

作成後、AI は静的検証（`validate-workflow.cjs`）と知識ロード順の確認（`--list-knowledge`）まで行い、形が正しいことを確かめる。

### STEP4. 一度動かし、問題を issue.md に記録して直す

実際にワークフローを 1 回走らせてみる。初回は「知識の粒度が粗い」「ゲートが厳しすぎ/緩すぎ」「フェーズ分割が実態に合わない」といった気づきが必ず出る。
発生した問題を `issue.md` に書き溜める。粒度は粗くてよい。例:

```markdown
# issue.md

## 実装フェーズ
- レビュー観点の知識が抽象的で、AI が表面的なレビューしかしなかった
- verify ステップのテストコマンドが実態と違った（lint も回したい）

## 設計フェーズ
- ギャップ分析の成果物フォーマットが決まっておらず毎回ブレる
```

記録できたら、AI に `issue.md` を渡して「この内容を踏まえてワークフローを修正して」と指示する。AI は該当する `devworkflow.yaml` / `knowledge` md を直し、再検証する。
これを数回繰り返して、自分のプロジェクトに馴染むワークフローへ育てる。

> **コツ**: 最初から完璧を狙わない。`_template` のまま一度動かし、ズレを `issue.md` に出し切ってから直すと早い。
> エージェントも最初は全ステップ「既定サブエージェント」で組み、必要なフェーズだけ専用エージェントに昇格させるとよい。

## 中核となる考え方

### 構造化情報（YAML）と自然言語（MD）の役割分担

devworkflow 設計の根幹。「機械で検証したいこと」と「AI の判断に委ねること」を分ける。

| 種別 | ファイル | 書くもの |
|------|----------|----------|
| 構造化（機械可読） | `devworkflow.yaml` | ステップ順序・担当・成果物・ゲート項目・遷移条件・知識参照 |
| 自然言語（AI 可読） | `knowledge/**/*.md` | レビュー観点・ヒアリングの掘り下げ方・記述例などの「どう判断・どう書くか」 |

迷ったら: 「順序・担当・機械検証したい」→ YAML。「どう判断するか」→ knowledge md。「どのワークフローでも共通の仕組み」→ 本体 `references/`。

### 知識の遅延ロードと読込確認

知識は 3 層（全体制御＋フェーズ＋作業）を段(stage)順でロードする。各段を読んだら「読んだ」ことを見出し照合で記録し、ゲートが段順で全部読んだかを検証する。

```text
(開始) → stage 順でロード → common（全体制御・全フェーズ共通）
       → common を全確認後 → phase（当該フェーズ 大枠→詳細）
       → phase を全確認後 → phase/step（作業単位・任意）
       → gate-check 通過で次へ
各段(stage)は大枠→詳細の順。読んだら confirm-read で見出しを記録し、gate-check が段順で網羅したか検証する。終わったフェーズの知識は再読不要。
```

これにより、セッションが切れても途中フェーズから「全体制御＋そのフェーズの知識だけ」で再開できる。

- `confirm-read` は実ファイルの先頭見出し（最初の `#` 行、無ければ先頭非空 80 文字）と申告した `--heading` を厳密一致（`#` マーカー込み）で照合し、一致した場合のみ記録する（不一致は exit 2）。
- `gate-check` は「今やる作業の知識を段順で全部読んだか」を検証する。未読・段順違反は exit 2。

### 決定論的ゲート

ゲートが強制するのは「機械的に検証できること」だけ。文言の内容判断（例:「観点をすべて検討したか」）は AI の責務。
ゲートが検証するもの: 前ステップの完了記録 ／ 必須成果物の実在・承認 ／ 知識読込の網羅性と段順 ／ 実行中ワークフロー名と YAML の一致。

### モード分岐（任意）

フェーズによっては、成果物の有無やフラグで「どう進めるか」が変わる場合がある。これを `phases[].mode_decision` で宣言し、評価結果を状態ファイルの `mode_results` に記録する。

- `init` 時に初期評価し、後続フェーズの判定材料が未確定のため、該当作業の着手時に `refresh-mode` で再評価して確定させる。
- `refresh-mode --set-flag <name>` で `mode_decision` の `when_flag` 用フラグ（`state.flags`）を立てられる。`<name>` は YAML に定義済みの名前に限定（未定義名は exit 1 で拒否）。
- 成果物の `approval_optional_when`（`{ variable, equals }`）を満たすモードのときだけ、gate-check は承認記録の検証をスキップする（実在検証は維持）。

### ステップ内反復の上限ガード（任意）

レビュー → 修正 → 再レビューのような反復は、`steps[].loop_limit` で上限を宣言し、`loop-incr` でカウントする。

- `loop-incr` は加算後が上限以上なら exit 3（上限到達＝残件を残して打ち切る合図）、未満なら exit 0。上限は `--max` ＞ yaml の `default_max` ＞ 既定 5 の優先順。
- `--counter` は yaml の `loop_limit.counter` に定義済みの名前に限定し、未定義名は state を汚さず exit 1 で拒否する（タイプミスで別カウンタが作られ上限ガードが無効化されるのを防ぐ）。

### 完了の根拠は実行結果（検証 `verify`）

AI は「できた」と自己申告しがち。完了は、**ハーネスが実行した検証コマンドの合格**で判定する。

```yaml
steps:
  - name: implement
    owner: sub
    delegate: implementer
    verify:
      - { name: lint,  level: static,   run: "<lint コマンド>",  fix: "指摘された箇所を直す" }
      - { name: unit,  level: behavior, run: "<テストコマンド>", fix: "失敗したテストと期待値を読んで実装を直す" }
```

- レベルは `static`（lint・型）→ `behavior`（テスト・起動）→ `system`（全体フロー）の順。下位が失敗したら上位は実行しない。
- `workflow-state.cjs verify --step <s>` が実行して結果（終了コード・ログのパス・失敗時の出力末尾と `fix`）を状態に記録する。`complete` は合格証拠がないと通らない。
- 失敗時は「何が・どのログに・どう直すか」を表示する。テストを弱めて通すのは禁止（横断ルール）。
- 単体テストだけでは、つないだときの不具合（インターフェース不一致・状態の伝播・環境差）を見逃すので、全体を通す `system` レベルを置く。

### 作る人と確かめる人を分ける（`checker`）

同じモデルが作って同じモデルが評価すると、自分に甘くなる。`checker`（`delegate` とは別の `agents` 名）を付けたステップは、
`review --verdict pass|fail --by <checker>` で別の checker の判定を記録しないと完了できない。検証が合格してからレビューし、検証をやり直したら再レビューが必要。
ハーネスが検証できるのは判定者の名前と順序まで。checker を本当に別の文脈で動かすのはオーケストレーター（AI）の責務。

### 作業項目（機能リスト）と WIP=1

`work-add --title "<振る舞い>" --verify "<検証コマンド>" [--step <s>]` で、振る舞い＋検証コマンド＋状態の三つ組を登録する。

```text
not_started → active（work-start。同時に 1 件） → passing（work-verify が検証に成功したときだけ）
                              └→ blocked（work-block） / dropped（work-drop・理由必須）
```

エージェントが自分で passing にはできない。ステップに紐づけると、そのステップの `complete` は紐づく項目がすべて passing / dropped であることを要求する。
VCR（検証済み ÷ 着手済み）は `show` / `metrics` / ダッシュボードに表示される。

### clean state（セッション終了時の状態）

`cross_cutting.clean_state` に、ビルド・テスト・起動経路（`checks[]` の `dimension: build|tests|startup`）と、デバッグコード等の取り残し（`forbid[]` の禁止パターン）を宣言する。
`finish` が必ず実行して合格を要求する（単独実行は `clean-check`）。「後で片付ける」は片付かないので、区切りごとに clean state に戻す。

### 引き継ぎ・決定ログ・再開

- `decide` — なぜその案か・却下した案を `decisions.md` に残す（会話の圧縮は「何を」を残して「なぜ」を落とすため）。
- `handoff` — 完了・進行中・壊れている/未検証・次の一手・再開手順を、状態から `handoff.md` に自動生成する。コンテキストが窓の 6 割を超えそうなら、焦って仕上げずに書いて区切る。
- `resume` — 新しいセッションの最初に実行。現在地・引き継ぎ・決定ログ・次の一手・読み直す知識のコマンドを表示する。

### ブロックの計測とハーネスの見直し

ブロックは `.workflow-blocks.jsonl` に追記され（状態は変更しない）、`metrics` でカテゴリ別に集計できる。
発火の多いゲートは効いている部品、一度も発火しない部品は冗長かもしれない。月 1 回程度、部品を 1 つずつ外して同じ課題を回し、劣化しなければ外す。

### 指示の肥大化を防ぐ

`validate-workflow` は、知識 md が 1 ファイル 150 行、1 ステップで読む知識が合計 400 行を超えると警告する（config の `lint` で変更可）。
「問題が起きたら規則を足す」だけを繰り返すと重要な規則が埋もれる。トピックごとの md に分割する。

---

# 付録: 詳細仕様

ここからは、仕組みを深く知りたい人・ワークフローを自分で手直しする人向けの詳細。

## A. 全体フロー（実行時）

```text
対象ワークフロー決定（--workflow の名前）
  → 全体制御＋初期フェーズの知識を --list-knowledge で段順解決
  → 各 md を read → confirm-read で記録
  → init で状態ファイル作成（workflow 名を記録）
  → 各ステップ start → 実行（作業項目は 1 件ずつ work-start → work-verify）
        → verify（検証コマンドをハーネスが実行）→ review（checker がある場合）→ complete → approve
  → gate-check exit 0 ?
       No / exit 2 → 理由と対処を確認して解消（未読・段順違反・未承認・未完了・検証不合格・レビュー未実施）→ ステップへ戻る
       Yes → 次はどこ？
              全完了       → finish: COMPLETE 終端検証 ＋ clean state 検証
              （区切り     → handoff を書いて中断。新しいセッションは resume から再開）
              進行不能     → ABORT escape hatch
              フェーズ跨ぎ → 現フェーズの知識のみ再解決（終わったフェーズは読み飛ばす）→ ステップへ戻る
              同フェーズ内 → ステップへ戻る
```

> 補足: この再構成では、`confirm-read` が状態ファイルに書き込むため **`init` を知識の読込より先**に行う
> （元の記事の図では「知識の読込 → init」の順に描かれていた。状態ファイルが無いと記録先が無いための調整。maintenance-guide.md 参照）。

状態ファイル（`.workflow-state.json`）の存在が「ワークフロー実行中」のマーカー。これが hook（`enforce-workflow-gate`）の発火条件になり、
サブエージェント委譲の直前に `gate-check` を自動実行してゲート未充足の委譲をブロックする。
過去の完了済み spec の状態ファイルが複数残っていても、mtime が最も新しい 1 件のみを「現在実行中」とみなして検査するため、過去 spec による誤ブロックは起きない。

## B. ディレクトリ構成

```text
devworkflow/                          ← スキル本体（このフォルダをコピーで移植・共有）
├── SKILL.md                          # スキル定義（AI 向け・汎用オーケストレーション）
├── README.md                         # 人間向け説明
├── maintenance-guide.md              # スキル本体を改造する保守者向けガイド
├── package.json                      # スクリプトの依存（js-yaml / ajv）
├── references/                       # ★フロー制御・横断作法の正本（SKILL.md から必読参照）
│   ├── flow-control.md               #   状態ファイル・ゲート・confirm-read・遅延ロード・検証・レビュー・作業項目・clean state・引き継ぎ・exit code
│   ├── cross-cutting-rules.md        #   横断ルール（委譲・作る人と確かめる人の分離・完了の根拠・WIP=1・承認・対話ルール）
│   └── harness-principles.md         #   ハーネスエンジニアリングの原則と各部品の対応（何の失敗を防ぐ部品か）
├── harness-gap-analysis.md           # 不足点の洗い出しと改善の記録（ハーネスエンジニアリングの観点）
├── scripts/                          # 汎用スクリプト（cwd 非依存・プロジェクト非依存）
│   ├── lib/devworkflow-config.cjs    #   共通設定ローダー（devworkflow.config.yaml の上方探索・解決の一元化）
│   ├── lib/devworkflow-runner.cjs    #   検証コマンドの実行・証拠のログ保存・禁止パターン走査（ハーネス側で実行）
│   ├── workflow-state.cjs            #   状態操作（init/start/complete/approve/confirm-read/refresh-mode/loop-incr/verify/review/work-*/finish/handoff/resume …）
│   ├── workflow-gate-check.cjs       #   遷移可否の決定論検証
│   ├── workflow-context.cjs          #   フェーズ断面抽出 / 知識ロード順解決
│   ├── validate-workflow.cjs         #   yaml の静的検証
│   ├── enforce-workflow-gate.cjs     #   委譲直前 hook（PreToolUse）
│   └── dashboard/serve-dashboard.cjs #   進捗ダッシュボードのローカルサーバー
└── workflows/
    ├── schema/                       # 各 yaml/json の JSON Schema（汎用）
    │   ├── devworkflow.schema.json
    │   ├── workflow-state.schema.json
    │   └── devworkflow-config.schema.json
    ├── devworkflow.example.yaml      # 全タグ網羅の記法例
    ├── devworkflow.config.example.yaml # プロジェクト設定の記法例
    ├── authoring-guide.md            # ゼロから新規ワークフローを作る手順（AI 向け）
    ├── _template/                    # ← 汎用スターター（コピー元・編集禁止）
    │   ├── devworkflow.yaml          #   setup（起動準備）→ spec（要求→ギャップ分析→計画）→ impl（契約→実装→独立レビュー→検証）
    │   └── knowledge/                #   一般的な開発プロセスの作法（EARS / Gherkin / 作業契約 / 採点基準など）
    └── <ワークフロー名>/             # ← ★自分で作るプロジェクト固有部分（内蔵する場合）
        ├── devworkflow.yaml          #   このワークフローの定義
        └── knowledge/                #   プロジェクト固有の知識 md 群（WF 固有分のみ）
```

- スキル本体（直下 md・`references/`・scripts・schema）は完全汎用。プロジェクト名・コマンド・フレームワーク名を一切含まない。
- 固有物はすべて `workflows/<名>/` に閉じる。プロジェクト名・コマンドはここ（と knowledge md）にだけ書く。
- ワークフローをスキル内蔵ではなく任意の場所に置きたい場合は、プロジェクトルートに `devworkflow.config.yaml` を置き `workflowsDir` を指定する（スクリプトは cwd から上位へ遡って最初の config を自動探索）。

## C. スクリプト

いずれも Node.js 製（`js-yaml` / `ajv` に依存）。生 JSON を手書きせず、必ずスクリプト経由で状態を更新する。
配置先の解決は共通ローダー `scripts/lib/devworkflow-config.cjs` が担う（スキーマ・内蔵 workflows は `__dirname` 基準＝cwd 非依存。外部ワークフロー配置・状態ファイル・成果物は cwd / config 基準）。

| スクリプト | 役割 |
|------------|------|
| `workflow-state.cjs` | 状態ファイルの生成・更新。進行（init/start/complete/approve/finish/abort）・知識（confirm-read/refresh-mode/loop-incr）・検証（verify/review/clean-check）・作業項目（work-*）・継続性（decide/handoff/resume/metrics）。書き込み前にスキーマ自己検証 |
| `workflow-gate-check.cjs` | 遷移可否の決定論検証（完了記録・成果物・承認・検証証拠・checker 判定・作業項目・遷移順序・知識読込確認・段順遵守・終端 COMPLETE/ABORT）。ブロックには対処ヒントを併記 |
| `workflow-context.cjs` | フェーズ断面抽出／知識ロード対象の段順解決（`--list-knowledge`） |
| `validate-workflow.cjs` | `devworkflow.yaml` のスキーマ適合・参照実在・遷移先・知識パス実在・delegate / checker 突合の静的検証。プレースホルダー残り・verify/checker/clean_state の欠落・知識 md の肥大化は警告（config があれば config も検証） |
| `lib/devworkflow-runner.cjs` | 検証コマンドの実行（レベル順・タイムアウト・ログ保存・プレースホルダー拒否）と禁止パターン走査 |
| `lib/devworkflow-config.cjs` | 共通設定ローダー（`devworkflow.config.yaml` の上方探索・`workflowsDir` / `specRoot` 解決）。利用側スクリプトが同じ解決結果になるよう一元化 |
| `dashboard/serve-dashboard.cjs` | 進捗状態をブラウザでライブ表示するローカルサーバー |

### 代表的なコマンド

```powershell
# 静的検証（作成・修正のたびに実行）
node scripts/validate-workflow.cjs --workflow <名>

# 知識のロード順を目視確認（他フェーズが混ざらないこと・段順を確認）
node scripts/workflow-context.cjs --workflow <名> --phase <phase> --list-knowledge

# 実行開始（状態ファイル作成。--workflow は init でのみ必須。以降は state から自動解決）
node scripts/workflow-state.cjs init --workflow <名> --feature <feature>

# 知識を読んだ記録（list-knowledge の出力順に、先頭見出しを厳密一致で申告）
node scripts/workflow-state.cjs confirm-read --feature <feature> --key <相対パス> --scope <common|phase|phase/step> --stage <n> --heading "# 先頭見出し"

# モード再評価（着手時にファイル有無・フラグを反映して mode_results を確定）
node scripts/workflow-state.cjs refresh-mode --feature <feature> [--set-flag <name> [--value true|false]]

# ステップ内反復の加算（上限到達で exit 3／未定義カウンタ名は exit 1）
node scripts/workflow-state.cjs loop-incr --feature <feature> --counter <name> [--max <n>] [--step <step>]

# 次ステップへ進めるか検証（exit 0 で遷移可、exit 2 でブロック。終端は --to COMPLETE / --to ABORT）
node scripts/workflow-gate-check.cjs --feature <feature> --to <step>

# 検証コマンドをハーネスが実行して証拠を記録（不合格は exit 2。合格するまで complete できない）
node scripts/workflow-state.cjs verify --feature <feature> --step <step>

# checker の独立レビュー結果を記録（--by は YAML の checker と一致が必要）
node scripts/workflow-state.cjs review --feature <feature> --step <step> --verdict pass --by <checker> --note "<要約>"

# 作業項目（機能リスト）: 追加 → 着手（WIP=1）→ 検証（合格のみ passing）→ コミット紐づけ
node scripts/workflow-state.cjs work-add --feature <feature> --title "<振る舞い>" --verify "<検証コマンド>" --step <step>
node scripts/workflow-state.cjs work-start --feature <feature> --id <n>
node scripts/workflow-state.cjs work-verify --feature <feature> --id <n>
node scripts/workflow-state.cjs work-commit --feature <feature> --id <n> --commit <sha>

# 完了（終端検証 ＋ clean state）。clean state だけを単独で確認するなら clean-check
node scripts/workflow-state.cjs finish --feature <feature>

# 決定ログ・引き継ぎ・再開・計測
node scripts/workflow-state.cjs decide --feature <feature> --title "<決定>" --reason "<理由>" --rejected "<却下した案>"
node scripts/workflow-state.cjs handoff --feature <feature> --note "<メモ>"
node scripts/workflow-state.cjs resume --feature <feature>
node scripts/workflow-state.cjs metrics --feature <feature>
```

## D. ワークフロー定義（devworkflow.yaml）の骨子

| キー | 必須 | 内容 |
|------|:----:|------|
| `version` | ○ | スキーマバージョン。現状 `1` のみ |
| `name` | ○ | ワークフロー名。状態ファイルの `workflow` と一致させる |
| `description` | – | ワークフローの説明 |
| `initial_phase` | ○ | 開始フェーズ名 |
| `cross_cutting` | – | 全フェーズ共通の横断ルール・全体制御の知識（`spec_root` と、完了時の `clean_state` もここ） |
| `agents` | – | 論理名 → 委譲先（専用エージェント／既定サブエージェント）のマッピング |
| `phases` | ○ | フェーズ定義の配列（各フェーズに `steps` と `rules`、任意で `mode_decision`） |

- `knowledge.sequence`: 段(stage)の配列。段は記載順＝読込順。パス記法は `...md`＝ファイル 1 件 ／ `.../`＝直下 md のみ ／ `.../**`＝配下 md を再帰全件。
- `agents` のモード: `dedicated`（専用エージェントを起動。`agent` 必須）か `default-subagent`（ホストツール既定の汎用サブエージェントを `model` 指定のみで起動。`agent` 任意）。移植性を重視するなら専用定義のパス（`definition`）を YAML に固定しない。
- `steps[]`: `name` / `title` / `owner`（main|sub）が必須。`knowledge` / `delegate` / `checker` / `verify` / `uses_skills` / `loop_limit` / `outputs` / `gate` などは任意。
- `verify[]`: ハーネスが実行する検証。`name` / `run`（必須。exit 0 で合格。`<...>` のプレースホルダーが残っていると実行拒否）、`level`（static→behavior→system、既定 behavior）/ `timeout_sec`（既定 300）/ `fix`（失敗時の対処ヒント）。`complete` には全件合格の証拠が必須。
- `checker`: 作る人（`delegate`）とは別の `agents` 名。`complete` には `review` コマンドによる pass 判定が必須（検証が合格してから、検証後に再レビュー）。
- `cross_cutting.clean_state`: `checks[]`（`verify[]` と同じ書式＋ `dimension`: build / tests / startup / other）と `forbid[]`（`name` / `pattern` 正規表現 / `paths` / `ext` / `fix`）。`finish` が実行して合格を要求する。
- config の `lint`（`maxKnowledgeLines` 既定 150 / `maxContextLines` 既定 400）: 知識 md の肥大化警告のしきい値。
- `loop_limit`: ステップ内反復の上限制御。`counter`（必須・`loop_counters` のカウンタ名）/ `default_max`（任意・既定 5）。
- `outputs[]`: `path`（`spec_root` 相対）・`approval`（required|none）が必須。`approval_optional_when`（`{ variable, equals }`・任意）で特定モード時に承認検証を省略できる。
- `rules[].next`: 他フェーズ名のほか、終端シンボル `COMPLETE`（全完了検証）/ `ABORT`（中断の escape hatch）を指定できる。
- 詳細な記法は `workflows/devworkflow.example.yaml`、構造定義は `workflows/schema/devworkflow.schema.json`。

## E. 実行状態ファイル（.workflow-state.json）

`<spec_root>/<feature>/.workflow-state.json` に記録される（`<spec_root>` はワークフロー定義 `cross_cutting.spec_root` ＞ config `specRoot` ＞ 既定 `specs`）。

| キー | 内容 |
|------|------|
| `workflow` / `feature` | 対象ワークフロー名・フィーチャー名 |
| `mode_results` | `mode_decision` の結果変数（任意キー→文字列値）。`init` で初期評価、`refresh-mode` で確定 |
| `flags` | `mode_decision` の `when_flag` 用フラグ（任意キー→真偽値）。`refresh-mode --set-flag` で設定 |
| `current` | 現在位置（phase / step） |
| `steps[]` | 各ステップの進捗（status / gate_checks_passed / outputs_approved / 委譲エージェント / `evidence`=検証の実行結果 / `review`=checker の判定） |
| `reads_confirmed[]` | 知識読込確認記録（key / scope / stage / heading / confirmed_at）。段順検証の材料 |
| `loop_counters` | ステップ内反復のカウンタ（無限ループ防止） |
| `work_steps[]` | 作業項目（機能リスト）: id / title（振る舞い）/ verify / status（not_started・active・blocked・passing・dropped）/ step / commit / evidence |
| `clean_state` | `finish` / `clean-check` の clean state 検証結果 |
| `plan` / `history[]` | 作業計画・履歴 |

状態ファイルと同じ `<spec_root>/<feature>/` に、次も置かれる: `evidence/`（検証ログ全文）・`decisions.md`（決定ログ）・`handoff.md`（引き継ぎ）・`.workflow-blocks.jsonl`（ブロックの追記ログ）。

## F. 強制の仕組み（二段構え）

1. **起動時ゲート（プロンプト）**: オーケストレーターエージェントが起動時に、スキル read ・ references read ・ 知識ロード＋confirm-read ・ 状態ファイル作成 ・ gate-check を踏む。
2. **委譲直前 hook（自動 gate-check）**: サブエージェント委譲の直前に hook（`enforce-workflow-gate` / PreToolUse / matcher: subagent）が gate-check を自動実行する。
   状態ファイルが存在する（＝実行中）ときのみ、ゲート未充足の委譲をブロックする。状態ファイルが無ければ素通りするので通常作業は巻き込まない。

### フックの登録

自動では登録されない。使う場合は、Claude Code の設定（`~/.claude/settings.json` またはプロジェクトの `.claude/settings.json`）に次を追加する。
`<スキルの絶対パス>` は配置したスキルディレクトリ。matcher はサブエージェント起動ツールの名前（環境により `Agent` または `Task`）。

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Agent|Task",
        "hooks": [
          { "type": "command", "command": "node \"<スキルの絶対パス>/scripts/enforce-workflow-gate.cjs\"" }
        ]
      }
    ]
  }
}
```

フックは stdin の JSON（`cwd` を含む）を読み、ゲート未充足なら exit 2 と理由・対処（stderr）でブロックし、ブロックを `.workflow-blocks.jsonl` に記録する。
完了済みの現在ステップ（ステップ間）は手戻りとみなさず素通りする。内部エラー（依存未インストール等）は exit 1（非ブロック）で警告のみ。

## G. その他の特徴

- **ワークフロー併存**: 新規機能開発／不具合対応など複数のワークフローを持ち、`--workflow <名>` で使い分け。
- **ワークフロー配置先の切替**: `devworkflow.config.yaml` の `workflowsDir` で、内蔵 `workflows/` 以外の任意の場所にワークフロー群を置ける（外部配置時は config 必須・内蔵のみなら不要）。`specRoot` で spec 出力ルートの既定も指定できる。
- **進捗ダッシュボード**: `serve-dashboard.cjs <feature>` でローカル HTTP サーバーが起動し、状態ファイルをブラウザでライブ表示（進捗概要＋検証・レビューの状態／作業項目と VCR／コミット状況／更新履歴）。feature 名のほか cwd 起点のフォルダパスも渡せる。
- **移植性**: スキル本体をコピーし、`workflows/<名>/` を新規作成すれば他プロジェクト・他ツールへ移植できる。

## H. さらに詳しく（スキル内のドキュメント）

| 目的 | 参照先 |
|------|--------|
| 実行時のオーケストレーション作法（要点） | `SKILL.md` |
| フロー制御の正本（必読） | `references/flow-control.md` |
| 横断ルール・対話作法の正本（必読） | `references/cross-cutting-rules.md` |
| 各部品が防ぐ失敗（ハーネスエンジニアリングの原則との対応） | `references/harness-principles.md` |
| 不足点の洗い出しと改善の記録 | `harness-gap-analysis.md` |
| ゼロからワークフローを作る手順 | `workflows/authoring-guide.md` |
| 作成の土台（コピー元） | `workflows/_template/` |
| 全タグの記法例 | `workflows/devworkflow.example.yaml` |
| プロジェクト設定の記法例 | `workflows/devworkflow.config.example.yaml` |
| 構成・移植手順の人間向け説明 | `README.md` |
| スキル本体そのものを改造する保守作業 | `maintenance-guide.md` |
