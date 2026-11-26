# 保守ガイド（スキル本体を改造する人向け）

ワークフローを作る・直すだけなら `workflows/authoring-guide.md` で足りる。
ここは **スキル本体（直下 md・`references/`・`scripts/`・`workflows/schema`）そのもの** を変更するときの注意と手順。

## 守るべき不変条件

1. **本体はプロジェクト非依存**: プロジェクト名・ビルドコマンド・フレームワーク名を一切書かない（例示は `<…>` のプレースホルダーか汎用語にする）。
2. **固有物は `workflows/<名>/` に閉じる**: YAML と `knowledge/**` だけ。本体の references を knowledge に重複させない。
3. **正本は 1 か所**: フロー制御の仕様は `references/flow-control.md`、横断ルールは `references/cross-cutting-rules.md`。
   `SKILL.md` は要点と参照だけ、`README.md` は人間向け説明。仕様を変えたら正本 → 実装 → README / SKILL.md の順に揃える。
4. **解決の一元化**: config の探索・`workflowsDir` / `specRoot` の解決は `scripts/lib/devworkflow-config.cjs` だけが行う。各スクリプトに解決ロジックを複製しない。
5. **状態は必ずスクリプト経由で更新**し、書き込み前にスキーマ自己検証する（失敗時は書かず exit 1）。
6. **ゲートは機械的に検証できることだけ**を強制する。文言の内容判断はゲートに入れない（AI の責務）。
7. **exit code 契約**（0 OK / 1 使用法・未定義名・内部エラー＝状態不変 / 2 ブロック・見出し不一致 / 3 ループ上限）を変えない。
8. SKILL.md の `description` は「Use when…」で始め、手順の要約を書かない（要約を読んだ AI が本文を読まずに従ってしまうため）。

## 変更の手順

| 変えたいもの | 触る順番 |
|--------------|----------|
| YAML のキーを増減 | `workflows/schema/devworkflow.schema.json` → `validate-workflow.cjs`（参照・整合検証）→ 利用側スクリプト → `devworkflow.example.yaml` → `_template` → flow-control.md / README の D 章 |
| 状態ファイルのキー | `workflows/schema/workflow-state.schema.json` → `workflow-state.cjs`（生成・更新）→ 参照側（gate-check / dashboard）→ flow-control.md 3 章 / README E 章 |
| ゲートの検証項目 | `workflow-gate-check.cjs`（`stepReasons` / `completeReasons`）→ flow-control.md 4 章 → 下の回帰確認 |
| コマンドの追加・引数変更 | `workflow-state.cjs`（冒頭コメントと `COMMANDS`）→ flow-control.md 2 章 → SKILL.md 早見表 → README C 章 |
| 共通ルール | `references/cross-cutting-rules.md` |

## 回帰確認（変更後に必ず実行）

一時ディレクトリに、`devworkflow.config.yaml`（`workflowsDir: wf`）と `wf/demo/`（`_template` のコピー、`name: demo`）を作り、cwd をそこにして実行する。

1. `validate-workflow.cjs --all` が OK。`--workflow _template` と `--file workflows/devworkflow.example.yaml --no-paths` も OK。
2. 壊した YAML（遷移先の typo・知識パスの欠落・未定義 delegate・スキーマ違反）で `validate-workflow.cjs` が NG（exit 1）になる。
3. `init` → 知識を読まずに `gate-check --to <最初のステップ>` が exit 2。誤った見出しの `confirm-read` が exit 2。
4. 段順を崩して `confirm-read` すると gate-check が段順違反で exit 2。順番どおりに再 `confirm-read` すると exit 0 になる。
5. 前ステップ未完了・成果物なし・未承認でそれぞれ gate-check が exit 2。`complete` は成果物が無いと exit 2。
6. `loop-incr`: 上限未満で exit 0、上限到達で exit 3。未定義カウンタ名は exit 1 で、状態ファイルがバイト単位で不変。`refresh-mode --set-flag` の未定義名も exit 1・状態不変。
7. 完了済みステップへの `start` が手戻りとして後続をリセットし、知識の読み直しを要求する。
8. `finish` は全完了時のみ成功。`abort` 後は `show` / `loop-show` 以外が exit 2。
9. フック（stdin に `{"tool_name":"Agent","cwd":"<プロジェクトの絶対パス>"}`）: 知識が未読なら exit 2、着手済み・`complete` 直後（ステップ間）は exit 0、状態ファイルが無い／終端済みなら exit 0。
   Windows の Git Bash では `cwd` に `$PWD`（`/c/...`）ではなく `cygpath -m "$PWD"` の値を渡す（Node が別パスと解釈して「状態なし」で素通りし、テストが偽の成功になる）。
10. ダッシュボード: `serve-dashboard.cjs` を起動し `/api/state` が JSON を返す。

10. 追加機能（ハーネスエンジニアリングの観点。詳細は `harness-gap-analysis.md`）: `verify`（不合格・合格・レベル順 SKIP・プレースホルダー拒否）／ `review`（checker 以外拒否・検証前拒否・検証後の再レビュー要求）／
    `work-*`（`--verify` 必須・WIP=1・合格のみ passing・紐づく項目未解決で `complete` ブロック）／ `finish` の clean state ／ `decide`・`handoff`・`resume`・`metrics` ／ 手戻りで証拠・判定がリセットされる。
    今回の追加分（回帰テストは手動実行のみで、自動テストは未整備）を変更したら、この項目を一通り流す。

## この再構成で「元の記事から読み取れなかった」ため設計した部分

（ハーネスエンジニアリング文書に基づく拡張 `verify` / `checker` / `clean_state` / 作業項目の三つ組 / `handoff` 等は、元の記事にはない追加機能。根拠は `references/harness-principles.md`。）

このスキルは、紹介記事の写真（15 枚）の記述をもとに再構成したもの。次の点は記事に具体的な記述が無く、整合する形で新規に設計した。
元のスキルと比べて確認が必要な場合の目安として残す。

| 領域 | 記事から読み取れた内容 | この実装での設計 |
|------|------------------------|------------------|
| `mode_decision` の形 | 「成果物の有無やフラグ」で分岐し、`mode_results` に記録、`when_flag`、`init` と `refresh-mode` で評価 | `variable` / `default` / `rules[]`（`when_exists` or `when_flag` ＋ `value`）。最初に一致した rule を採用 |
| `knowledge.sequence` の要素 | 段(stage)の配列。記載順＝読込順。パス記法 3 種 | 文字列、または文字列の配列を 1 段とする。段番号は層（common/phase/step）ごとに 1 始まり |
| `rules[]` | `next` に他フェーズ名または COMPLETE/ABORT | `next` ＋任意の `when: {variable, equals}`、`description`。省略時は定義順の次 |
| `gate`（step の任意キー） | 「ゲート項目」とだけ記載 | `requires_steps` / `requires_files`（機械検証）、`checklist`（AI の自己確認のみ） |
| 手戻り | 「フェーズ跨ぎ」で現フェーズの知識のみ再解決 | 完了済みステップへの `start` で、以降に着手した全ステップをリセット（`started_seq` で範囲判定）。読み直しを要求 |
| 知識の再確認 | セッション再開で途中フェーズから再開できる | 再 `confirm-read` は古い記録を消して末尾に記録し直す（順序是正にも使える） |
| `list-knowledge` の出力 | 段順に解決する | 見出しを出さない（読まずに申告できないようにするため）。`--feature` で `[確認済]` を表示 |
| 起動順序 | 図では「知識の読込 → init」 | `confirm-read` は状態ファイルに書くため `init` を先に行う |
| フック | `enforce-workflow-gate` / PreToolUse / matcher: subagent / 最新 mtime 1 件のみ | `scripts/enforce-workflow-gate.cjs`。終端済みは素通り、対象は `current.step`（未着手なら現フェーズ先頭） |
| `references/*.md`・`cross-cutting-rules.md` の本文 | 収録する項目名のみ（状態ファイル・ゲート・confirm-read・遅延ロード・終端・メイン/サブ委譲の原則・ステップ省略禁止・対話ルール） | 本文は新規に執筆 |
| `_template` / `authoring-guide.md` の本文 | spec（要求→ギャップ分析→計画）→ impl の骨格、EARS / Gherkin | 本文は新規に執筆 |
| ダッシュボード | 進捗概要／作業ステップ／コミット状況／更新履歴をブラウザでライブ表示 | 標準 `http` のみ・127.0.0.1 限定・2 秒ポーリング |
| `plan` / `work-*` | 状態に `plan` / `work_steps[]` / `history[]` がある | 記録用コマンドとして新設。のちに `work-*` を、検証コマンド必須・WIP=1・合格のみ passing の機能リストへ拡張（`harness-gap-analysis.md` G3） |

元のスキルの実物と突き合わせる場合は、まず上の表の項目（YAML スキーマの細部・既存の `_template` / `references` の本文）を比べる。
