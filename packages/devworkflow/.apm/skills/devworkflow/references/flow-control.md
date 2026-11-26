# フロー制御の正本

状態ファイル・ゲート・confirm-read・知識の遅延ロード・終端・モード分岐・反復上限の仕様。
どのワークフローでも共通の仕組みはここに集約する（SKILL.md から必読参照）。
実装は `scripts/` にあり、本書と食い違ったら実装（と本書）を直す（maintenance-guide.md）。

## 1. exit code 契約

| code | 意味 | 例 |
|------|------|----|
| 0 | OK | gate-check 遷移可 / loop-incr 上限未満 |
| 1 | 使用法・未定義名・内部エラー。**状態は変更されない** | 未定義のフラグ名・カウンタ名 / `--feature` 欠落 / スキーマ自己検証失敗 |
| 2 | ゲートブロック・見出し不一致・検証不合格・WIP 違反 | gate-check 未充足 / confirm-read の見出し不一致 / verify・work-verify・clean-check の不合格 / work-start の WIP=1 違反 / 終端後の操作 |
| 3 | ループ上限到達（`loop-incr` のみ） | 加算後のカウント ≧ 上限 |

## 2. コマンド一覧

`<skill>` はスキルのディレクトリ。cwd はプロジェクトルート。

| コマンド | 役割 |
|----------|------|
| `workflow-state.cjs init --workflow <名> --feature <f> [--force]` | 状態ファイル作成。**`--workflow` が必要なのは init だけ**（以降は状態から自動解決）。`_` で始まる雛形は不可 |
| `... show --feature <f> [--json]` | 現在位置・各ステップの進捗を表示 |
| `... confirm-read --feature <f> --key <相対パス> --scope <common\|phase\|phase/step> --stage <n> --heading "<先頭見出し>" [--phase <p>] [--step <s>]` | 知識を読んだ記録 |
| `... refresh-mode --feature <f> [--set-flag <name> [--value true\|false]]` | モード再評価（フラグ設定つき） |
| `... start --feature <f> --step <s> [--agent <論理名>]` | ゲート検証 → 着手。未充足は exit 2 |
| `... complete --feature <f> --step <s>` | 成果物の実在を確認して完了 |
| `... approve --feature <f> --step <s> [--output <path>]` | ユーザー承認済みの成果物を記録 |
| `... loop-incr --feature <f> --counter <name> [--max <n>] [--step <s>]` | 反復カウント。上限到達で exit 3 |
| `... loop-show --feature <f> [--counter <name>]` | カウンタ表示 |
| `... finish --feature <f>` | COMPLETE の終端検証 → 終端へ |
| `... abort --feature <f> --reason "<理由>"` | ABORT（進行不能時の escape hatch） |
| `... verify --feature <f> --step <s>` | YAML の `verify`（検証コマンド）を**ハーネスが実行**し、証拠を記録。不合格は exit 2（8 章） |
| `... review --feature <f> --step <s> --verdict <pass\|fail> --by <checker> [--note ...]` | checker の独立レビュー結果を記録（9 章） |
| `... clean-check --feature <f>` | `clean_state`（ビルド・テスト・起動経路・取り残し）を実行して記録（12 章） |
| `... work-add --feature <f> --title "<振る舞い>" --verify "<検証コマンド>" [--step <s>]` | 作業項目（機能リスト）を追加。`--verify` は必須（10 章） |
| `... work-start\|work-verify\|work-block\|work-drop\|work-commit --feature <f> --id <n> ...` | 作業項目の状態遷移。passing になれるのは `work-verify` の合格のみ。同時 active は 1 件 |
| `... decide --feature <f> --title "<決定>" --reason "<理由>" [--rejected "<却下案>"]` | 決定ログ（`decisions.md`）に追記（13 章） |
| `... handoff --feature <f> [--note ...]` / `resume --feature <f>` | 引き継ぎ（`handoff.md`）の生成 / 新しいセッションでの再開表示（13 章） |
| `... metrics --feature <f> [--json]` | ブロック回数・VCR・ステップ所要などの計測（14 章） |
| `... plan --feature <f> --text "<計画>"` | 作業計画の記録 |
| `workflow-gate-check.cjs --feature <f> --to <step\|COMPLETE\|ABORT>` | 遷移可否の決定論検証（読み取り専用） |
| `workflow-context.cjs --workflow <名> [--phase <p>] [--step <s>] --list-knowledge [--feature <f>] [--json]` | 知識ロード対象を段順に解決 |
| `workflow-context.cjs --workflow <名> --phase <p>` | フェーズ断面（JSON）を出力 |
| `workflow-context.cjs --list-workflows` | 利用可能なワークフロー一覧 |
| `validate-workflow.cjs --workflow <名>\|--all\|--file <yaml> [--no-paths]` | YAML の静的検証（作成・修正のたびに実行） |
| `dashboard/serve-dashboard.cjs [<feature>\|<フォルダ>] [--port <n>]` | 進捗をブラウザでライブ表示（127.0.0.1 のみ） |

## 3. 状態ファイル

- 場所: `<spec_root>/<feature>/.workflow-state.json`。**存在すること＝「ワークフロー実行中」のマーカー**。
- `<spec_root>` の優先順: ワークフロー定義の `cross_cutting.spec_root` ＞ config の `specRoot` ＞ 既定 `specs`。
  相対パスは projectRoot（config のあるディレクトリ。config が無ければ cwd）基準。
- 構造は `workflows/schema/workflow-state.schema.json`。主なキー:

  | キー | 内容 |
  |------|------|
  | `workflow` / `feature` | 対象ワークフロー名・feature 名 |
  | `mode_results` | `mode_decision` の結果変数（キー→文字列）。`init` で初期評価、`refresh-mode` で確定 |
  | `flags` | `mode_decision` の `when_flag` 用フラグ（キー→真偽）。`refresh-mode --set-flag` で設定 |
  | `current` | 現在位置（phase / step） |
  | `steps[]` | 各ステップの進捗（status / gate_checks_passed / outputs_approved / 委譲エージェント / `evidence`=検証の実行結果 / `review`=checker の判定） |
  | `reads_confirmed[]` | 知識読込確認記録（key / scope / stage / heading / confirmed_at）。段順検証の材料 |
  | `loop_counters` | ステップ内反復のカウンタ（無限ループ防止） |
  | `plan` / `work_steps[]` / `history[]` | 作業計画・作業項目（機能リスト）・履歴 |
  | `clean_state` | `finish` / `clean-check` の clean state 検証結果 |
  | `terminal` | 終端到達後に `COMPLETE` / `ABORT` |

- **生 JSON を手書きしない。** 必ず `workflow-state.cjs` 経由で更新する（書き込み前にスキーマ自己検証し、失敗時は書かない）。
- 状態ファイルが複数残っている場合（過去の完了済み feature）、フックは **mtime が最も新しい 1 件のみ**を「現在実行中」とみなす。
  終端済み（COMPLETE / ABORT）ならフックは素通りする。

## 4. 決定論的ゲート

ゲートが強制するのは**機械的に検証できることだけ**。文言の内容判断（「観点をすべて検討したか」等）は AI の責務。

`gate-check --to <step>` / `start` が検証するもの:

1. 実行中ワークフロー名（状態）と YAML の `name` の一致。終端済みでないこと。
2. 同一フェーズ内の先行ステップがすべて `completed` で、その成果物が実在し、`approval: required` のものは承認済み
   （`approval_optional_when` が現在のモードで成立していれば承認検証のみ省略。実在検証は維持）。
3. フェーズ先頭のステップなら、遷移元フェーズからの**有効な遷移**であること
   - 前向き（定義順で前のフェーズ → このフェーズ）: 遷移元フェーズの全ステップが完了済みで成果物が揃っている
   - 後ろ向き（手戻り）: 遷移元フェーズに着手済みであること
   - 初期フェーズの先頭は無条件。`rules[].when` が成立しているものだけが有効な遷移。`rules` 省略時は定義順の次（最後なら COMPLETE）
4. ステップ固有の追加ゲート（`gate.requires_steps` の完了・成果物、`gate.requires_files` の実在）。`gate.checklist` は AI の自己確認用で機械検証しない。
5. 知識の読込（common ＋ 当該フェーズ ＋ 当該ステップ）が**網羅**され、**段順**どおりであること（5 章）。
6. 先行ステップに `verify` があれば合格の証拠、`checker` があれば pass の判定があること（`complete` が既に要求済みだが、ゲートも再確認する）。紐づく作業項目が解決済みであること。

`complete` も同じ根拠を要求する: **検証の合格証拠（8 章）・checker の pass 判定（9 章）・紐づく作業項目の passing / dropped（10 章）**が揃わないと完了にできない（exit 2）。
ブロックメッセージは「理由」と「対処」（何をどう直すか）を併記する。ブロックは `<spec_root>/<feature>/.workflow-blocks.jsonl` に追記され、`metrics` で集計できる（14 章。`gate-check` の単独実行は記録しない）。

`--to COMPLETE`（終端検証）: 現在フェーズから COMPLETE へ遷移でき、初期フェーズを含む着手済みの全フェーズの全ステップが完了し、成果物が揃っていること。
`--to ABORT`: 名前一致・未終端のみ検証（進行不能時の escape hatch。理由は `abort --reason` で記録）。

## 5. 知識の遅延ロードと読込確認

知識は **3 層**を **段(stage)順**にロードする。各段を読んだら「読んだ」ことを見出し照合で記録し、ゲートが段順で全部読んだかを検証する。

| scope | 何 | YAML |
|-------|-----|------|
| `common` | 全体制御（全フェーズ共通） | `cross_cutting.knowledge` |
| `phase` | 当該フェーズ | `phases[].knowledge` |
| `phase/step` | 当該作業（任意） | `steps[].knowledge` |

- `knowledge.sequence` は段の配列。**記載順＝読込順**。1 つの段は文字列 1 件、または文字列の配列（段内は記載順）。
- パス記法（ワークフローディレクトリ相対）: `x.md`＝ファイル 1 件 ／ `dir/`＝直下の md のみ ／ `dir/**`＝配下の md を再帰全件。
- `list-knowledge` の出力順＝読む順（common → phase → phase/step、各層は段順）。**見出しは出力しない**（読まずに申告できないようにするため）。
- 各行の `scope` / `stage` / `phase` / `step` / `key` は、`confirm-read` に**表示どおり**渡す（`--phase` / `--step` も省略しない）。
  `--phase` の既定は状態の `current.phase` なので、次フェーズの先頭ステップに着手する前（`current` がまだ前のフェーズ）は、`--phase` を明示しないと exit 2 になる。
- `confirm-read` は、実ファイルの先頭見出し（最初の `#` 行。無ければ先頭の非空行の先頭 80 文字。コードフェンス内は無視）と
  `--heading` を **`#` マーカー込みで厳密一致**で照合し、一致した場合のみ記録する（不一致は exit 2）。
  `list-knowledge` に無い組合せ（key / scope / stage）も exit 2。
- 同じ知識を再度 `confirm-read` すると、古い記録を消して**末尾に記録し直す**（セッション再開時の読み直し・段順違反の是正に使う。順番どおり読み直せば段順違反は解消する）。
- ゲートは「今やる作業の知識を段順で全部読んだか」を検証する。未読・段順違反は exit 2。
- 終わったフェーズの知識は再読不要。フェーズをまたぐときは遷移先フェーズの知識だけを読む。
  これにより、セッションが切れても途中フェーズから「全体制御＋そのフェーズの知識だけ」で再開できる。

## 6. モード分岐（任意）

フェーズによっては、成果物の有無やフラグで「どう進めるか」が変わる。`phases[].mode_decision` で宣言し、結果を状態の `mode_results` に記録する。

- `variable`（結果変数名）／ `default` ／ `rules[]`（上から評価、最初に一致した `value` を採用。`when_exists`=成果物の実在、`when_flag`=フラグが true）。
- `init` 時に初期評価する。後続フェーズの判定材料が未確定のため、該当作業の着手時に `refresh-mode` で再評価して確定させる。
- `refresh-mode --set-flag <name>` で `state.flags` のフラグを立てられる。`<name>` は YAML の `when_flag` に定義済みの名前に限る（未定義名は exit 1 で拒否）。
- 成果物の `approval_optional_when: { variable, equals }` を満たすモードのときだけ、gate-check は承認記録の検証をスキップする（実在検証は維持）。

## 7. ステップ内反復の上限ガード（任意）

レビュー → 修正 → 再レビューのような反復は、`steps[].loop_limit`（`counter` 必須 / `default_max` 任意）で上限を宣言し、`loop-incr` でカウントする。

- `loop-incr` は加算後のカウントが上限以上なら **exit 3**（上限到達＝残件を残して打ち切る合図）、未満なら exit 0。
- 上限の優先順: `--max` ＞ YAML の `default_max` ＞ 既定 5。
- `--counter` は YAML の `loop_limit.counter` に定義済みの名前に限る。未定義名は状態を汚さず **exit 1** で拒否する
  （タイプミスで別カウンタが作られ、上限ガードが無効化されるのを防ぐ）。

## 8. 検証の証拠（`steps[].verify`）— 完了の根拠は実行結果

エージェントは「できた」と自己申告しがち（検証ギャップ）。完了は、**ハーネスが実行した検証コマンドの合格**で判定する。

- `verify[]` の各要素: `name` / `run`（シェルコマンド。projectRoot で実行。exit 0 で合格）/ `level` / `timeout_sec`（既定 300）/ `fix`（失敗時の対処ヒント）。
- **レベル順**: `static`（lint・型）→ `behavior`（テスト・起動。既定）→ `system`（全体フロー）。下位が失敗したら上位は実行しない（`SKIP` と表示）。
- `workflow-state.cjs verify --step <s>` が実行し、結果（exit・ログのパス・失敗時の出力末尾と `fix`）を `steps[].evidence` に記録する。ログ全文は `<spec_root>/<feature>/evidence/` に残る。
- `complete` は、証拠が存在し、**全項目が合格**で、**着手後に取得**され、YAML の `verify` の全項目を含むことを要求する。手戻りで証拠は無効化される。
- `<...>` 形式の未置換プレースホルダー（雛形のコマンド）を含むコマンドは**実行を拒否**する（`validate-workflow` も警告）。
- 不合格の出力は「何が・どのログに・どう直すか」を示す。これを読んで直し、再実行する（テストを弱めて通さない）。
- セキュリティ: `run` は YAML 作者が書いたコマンドを `shell` で実行する。信頼できないワークフロー定義は実行しない。

## 9. 独立レビュー（`steps[].checker`）— 作る人と確かめる人を分ける

同じモデルが作り、同じモデルが評価すると、自分に甘くなる。確かめるのは**別の checker**（`agents` の別の論理名）。

- `checker` は `delegate` と別の `agents` 名にする（`validate-workflow` が強制）。
- checker に成果物・要求・検証証拠を渡して独立レビューさせ、結果を `review --verdict pass|fail --by <checker>` で記録する。`--by` は YAML の `checker` と一致が必要。
- `verify` があるステップでは、**検証が合格してから**レビューする（証拠なしのレビューは根拠にならない）。検証をやり直したら**再レビュー**（判定が最新の証拠より古いと `complete` がブロックされる）。
- 限界: ハーネスは「判定者の名前」と「順序」しか検証できない。checker を本当に別の文脈（別セッション・別モデル）で動かすのはオーケストレーター（AI）の責務（cross-cutting-rules 2・3 章）。

## 10. 作業項目（機能リスト）と WIP=1

`work_steps` は「振る舞い（title）＋検証コマンド（verify）＋状態（status）」の三つ組。AI の記憶ではなく、状態ファイルが「何を作るか・どこまで済んだか」の単一の正本になる。

- 状態: `not_started` → `active`（`work-start`）→ `passing`（`work-verify` の合格のみ）／ `blocked`（`work-block`）／ `dropped`（`work-drop`・理由必須）。**直接 passing にはできない**。
- **WIP=1**: 同時に `active` にできるのは 1 件。2 件目の `work-start` は exit 2。終わらせてから次へ（複数同時に進めるとすべてが中途半端になる）。
- `work-add --step <s>` で紐づけると、そのステップの `complete` は紐づく項目がすべて `passing` / `dropped` であることを要求する。`finish` / `--to COMPLETE` は全項目の解決を要求する。
- VCR（Verified Completion Rate）= `passing` ÷ 着手済み（`active`+`blocked`+`passing`）。`show` / `metrics` に表示される。
- 粒度の目安: 1 セッションで完了できる大きさ（広すぎると終わらず、狭すぎると管理が増える）。

## 11. 手戻り（完了済みステップへの再着手）

完了済み（`completed`）のステップに `start` すると、そのステップと「それ以降に着手したすべてのステップ」を未着手へ戻す
（承認・検証証拠・レビュー判定・反復カウンタ・古い知識確認も無効化）。ゲートも同じリセット後の状態で検証するので、**知識の読み直し**が必要になる。
`list-knowledge --feature <f> --step <s>` は手戻り時にリセット後の状態で `[確認済]` / `[未確認]` を表示する。
手戻りの経路（後ろ向きの遷移）を使う場合は `rules[].next` にそのフェーズを書く（`when` 付きにできる）。

## 12. clean state（セッション終了時の状態）

「コードがコンパイルできる」だけでは clean ではない。`cross_cutting.clean_state` に、次の 5 つの観点を機械検証として宣言する。

| 観点 | 宣言の仕方 |
|------|------------|
| ビルドが通る | `checks[]` の `dimension: build` |
| テストが通る（既存テストを壊していない） | `dimension: tests` |
| 標準の起動経路が使える | `dimension: startup` |
| デバッグコード・一時物の取り残しがない | `forbid[]`（行に一致する正規表現を禁止。対象パスが存在しないと違反扱い） |
| 進捗が記録されている | 組み込み: 作業項目がすべて解決済み・全ステップ完了（`finish` の終端検証）。引き継ぎは `handoff` |

- `finish` は clean state を**必ず実行**して合格を要求する（不合格は exit 2。結果は `state.clean_state` に記録）。単独実行は `clean-check`。
- 「後で片付ける」は片付かない。次のセッションは片付けのために存在せず、散らかった上に積むため。区切りごとに clean state に戻す。
- `validate-workflow` は clean_state 未定義、または build / tests / startup の観点が欠けていると警告する。

## 13. 引き継ぎ・決定ログ・再開（セッションをまたぐ継続性）

コンテキストは有限。長い作業は途中でセッションが切れ、圧縮は「何を」を残して「なぜ」を落とす。次のセッションが迷わないよう、**書き出して**おく。

- `decide --title ... --reason ... [--rejected ...]` → `<spec_root>/<feature>/decisions.md` に追記（なぜその案か・却下した案）。
- `handoff [--note ...]` → `<spec_root>/<feature>/handoff.md` を**状態から自動生成**（現在地・完了・進行中・壊れている/未検証/未解決・作業項目・次の一手・再開手順）。手書きしない。
- `resume` → 新しいセッションの最初に実行。現在地・handoff・決定ログの末尾・次の一手・読み直すべき知識のコマンドを表示する。
- 区切り: コンテキスト窓の 6 割を超えそうなら焦って仕上げず、`handoff` を書いて区切る（残りが少ないと検証を飛ばして安易な解に流れやすい）。

## 14. 計測（`metrics`）とハーネスの見直し

- ブロックは `.workflow-blocks.jsonl` に（時刻・発生元 `state`/`hook`・対象・カテゴリ）で追記される。カテゴリ: `knowledge-unread` / `knowledge-order` / `step-incomplete` / `output-missing` / `output-unapproved` / `evidence-missing` / `review-missing` / `work-unresolved` / `transition` / `gate-file` / `heading-mismatch` / `wip` / `clean-state`。
- `metrics` はカテゴリ別のブロック数・VCR・反復カウンタ・ステップ所要を表示する。**発火の多いゲートは効いている部品**、一度も発火しない部品は冗長かもしれない。
- 定期見直し（目安: 月 1 回）: 部品を 1 つずつ外して同じ課題を回し、劣化するかを見る。劣化しなければ外す。ただし単独の削除判断は失敗の原因分析と併せて行う。
- 失敗を見つけたら「どの層の欠陥か」を特定してその層を直す: タスク定義（contract・受け入れ基準）／文脈（知識）／環境（setup・clean state）／検証（verify・checker）／状態（handoff・状態ファイル）。

## 15. 強制の二段構え

1. **起動時ゲート（プロンプト）**: オーケストレーターが起動時に、スキル read ・ references read ・ 知識ロード＋confirm-read ・ 状態ファイル作成 ・ gate-check を踏む（SKILL.md「実行手順」）。
2. **委譲直前 hook（自動 gate-check）**: サブエージェント委譲の直前に hook（`enforce-workflow-gate` / PreToolUse / matcher: `Agent`）が gate-check を自動実行する。
   状態ファイルが存在する（＝実行中）ときだけ、ゲート未充足の委譲をブロックする。状態ファイルが無ければ素通りするので通常作業は巻き込まない。
   対象ステップは `current.step`（未着手なら現在フェーズの先頭ステップ）。

## 16. 設定とワークフローの解決

- `devworkflow.config.yaml`（任意）を cwd から上位へ遡って最初の 1 つを自動探索する。キーは `workflowsDir` と `specRoot`（`workflows/devworkflow.config.example.yaml`）。
- ワークフロー名の解決順: config の `workflowsDir` 配下 → スキルに内蔵の `workflows/`。外部に置くなら config が必須、内蔵のみなら不要。
- スキーマと内蔵 workflows は `__dirname` 基準（cwd 非依存）。外部ワークフロー・状態ファイル・成果物は cwd / config 基準。
