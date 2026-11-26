---
name: devworkflow
description: Use when a development task must follow a user-defined multi-phase flow (例 要求→設計→実装→検証) whose phase order, required knowledge reading, verification evidence and approvals are enforced by gate scripts, or when creating, fixing or validating such a workflow (devworkflow.yaml, ワークフロー定義, ゲート, フェーズ制御, 知識の遅延ロード, 状態ファイル)
---

# devworkflow（汎用オーケストレーター）

多フェーズの開発作業を、**順番を飛ばさず・読むべき知識を読み飛ばさず・実行結果を根拠に完了させる**。
フローは YAML（`devworkflow.yaml`）で定義し、各フェーズの区切り（ゲート）ではスクリプトが
「前の作業が終わっているか」「読むべき知識を読んだか」「検証コマンドが合格したか」「別の checker が確かめたか」「成果物が承認されたか」を機械的に検証する。未充足なら次へ進めない。

**YAML を自動実行するエンジンは存在しない。** フローを動かすのはあなた（メインエージェント）。
YAML は毎回参照する設計図であり、同時に検証スクリプトの入力でもある。

このスキル本体（直下の md・`references/`・`scripts/`・`workflows/schema`）はプロジェクト非依存。
プロジェクト固有の内容はすべて `workflows/<ワークフロー名>/`（`devworkflow.yaml` と `knowledge/**`）に閉じる。

## 開始前の必読（省略しない）

1. [references/flow-control.md](references/flow-control.md) — フロー制御の正本（状態ファイル・ゲート・confirm-read・検証・レビュー・作業項目・clean state・引き継ぎ・exit code）
2. [references/cross-cutting-rules.md](references/cross-cutting-rules.md) — 横断ルール（委譲・作る人と確かめる人の分離・完了の根拠・WIP=1・承認・対話）

## 何をするか

| 依頼 | 進め方 |
|------|--------|
| 既存ワークフローで作業を進める | 下の「実行手順」 |
| 前のセッションの続きをする | `workflow-state.cjs resume --feature <f>` から始める（下の C） |
| 新しいワークフローを作る・直す | [workflows/authoring-guide.md](workflows/authoring-guide.md) に従う（雛形は `workflows/_template/`） |
| このスキル本体を改造する | [maintenance-guide.md](maintenance-guide.md)（設計の根拠は [references/harness-principles.md](references/harness-principles.md)） |

スクリプトは **プロジェクトのルートを cwd にして** `node <このスキルのディレクトリ>/scripts/...` で実行する
（状態ファイル・成果物・外部ワークフローは cwd / config 基準で解決される）。以下は `<skill>` と略す。
初回に `Cannot find module` / 依存未インストールと出たら、`<skill>` で `npm install`（js-yaml / ajv）を実行する（ユーザーに確認してから）。

## 実行手順

### A. 起動時ゲート（作業開始前に必ず踏む）

1. `node <skill>/scripts/workflow-context.cjs --list-workflows` で候補を見て、使う **ワークフロー名** と **feature 名**（作業単位の名前）をユーザーと決める。
2. `node <skill>/scripts/validate-workflow.cjs --workflow <名>` が OK であること（NG なら先に直す。警告も読む）。
3. `node <skill>/scripts/workflow-state.cjs init --workflow <名> --feature <f>` — 状態ファイルを作る（以降 `--workflow` は不要）。
4. 知識をロードする（詳細は flow-control.md「知識の遅延ロード」）:
   `node <skill>/scripts/workflow-context.cjs --workflow <名> --phase <初期フェーズ> --list-knowledge --feature <f>`
   の出力順に **各 md を実際に read** し、先頭見出しを `workflow-state.cjs confirm-read ...` で申告する（`common` → `phase`）。

### B. ステップのループ（全ステップで同じ）

1. **着手前**: 必要なら `refresh-mode`（モード再評価）。`--phase <p> --step <s> --list-knowledge --feature <f>` で未確認の知識を出し、順に read → `confirm-read`。
   各行の `scope` / `stage` / `phase` / `step` / `key` は **表示どおり** `confirm-read` に渡す（`--phase` / `--step` を省略しない。次フェーズ先頭では省略すると exit 2）。
2. `workflow-gate-check.cjs --feature <f> --to <step>` が exit 0 になることを確認 → `workflow-state.cjs start --feature <f> --step <step>`。
   exit 2 なら **理由と「対処」**（未読・段順違反・未承認・未完了・検証不合格…）を読んで解消する。ゲートを迂回しない。
3. **実行**: YAML の `owner` に従う。`main` は自分で実施、`sub` は `delegate` の論理名が指す委譲先（`agents`）へ委譲する。
   委譲の直前にはフックが gate-check を自動実行する（登録は README.md）。範囲は contract で合意し、**作業項目は 1 件ずつ**（`work-add --verify` → `work-start` → 実装 → `work-verify` で passing）。
4. 成果物（`outputs`）を `<spec_root>/<成果物path>` に作成。**`verify` があるステップは `workflow-state.cjs verify` を実行し、合格してから** `complete`。
   失敗したらログと「対処」を読んで直す（テストを弱めて通さない）。
5. **`checker` があるステップは、作った人とは別の文脈の checker に独立レビューさせ**、`review --verdict pass|fail --by <checker>` で記録（検証が合格してから。fail なら直して verify → 再レビュー）。
6. `approval: required` の成果物は **ユーザーに承認を求め**、承認の言葉を得てから `approve`。AI の自己判断で承認しない。
7. レビュー→修正のような反復は `loop-incr --counter <名>` でカウントする。exit 3（上限到達）は「残件を明記して打ち切る」合図。
8. 判断の理由は `decide` で残す。次のステップへ。**フェーズをまたぐときは、遷移先フェーズの知識だけ**を読む（終わったフェーズの知識は再読不要）。

### C. 区切り・再開・終端

- **区切り**: コンテキストが窓の 6 割を超えそうなら焦って仕上げず、`workflow-state.cjs handoff --feature <f>` で引き継ぎ（`handoff.md`）を書いて区切る。
- **再開**（新しいセッション）: `workflow-state.cjs resume --feature <f>` で現在地・引き継ぎ・決定ログ・次の一手を確認し、表示された知識（common ＋ 現在フェーズ・ステップ）を**順番どおり再 read → `confirm-read`**。
  `[確認済]` でも新しいセッションのあなたの記憶には無い。
- **完了**: 全ステップ完了後に `workflow-state.cjs finish --feature <f>`（COMPLETE の終端検証 **と clean state**: ビルド・テスト・起動経路・取り残し。exit 2 なら理由と対処を解消）。
- **中断**: 進行不能なら `workflow-state.cjs abort --feature <f> --reason "<理由>"`（ABORT）。ユーザーに状況を報告する。

## コマンド早見表

```text
node <skill>/scripts/validate-workflow.cjs  --workflow <名> | --all | --file <yaml> [--no-paths]
node <skill>/scripts/workflow-context.cjs   --workflow <名> [--phase <p>] [--step <s>] --list-knowledge [--feature <f>]
node <skill>/scripts/workflow-gate-check.cjs --feature <f> --to <step|COMPLETE|ABORT>
node <skill>/scripts/workflow-state.cjs     <サブコマンド> --feature <f> ...
   進行   : init / start / complete / approve / finish / abort / show
   知識   : confirm-read / refresh-mode / loop-incr / loop-show
   検証   : verify / review / clean-check
   作業項目: work-add / work-start / work-verify / work-block / work-drop / work-commit
   継続性 : decide / handoff / resume / metrics / plan
node <skill>/scripts/dashboard/serve-dashboard.cjs [<feature>|<フォルダ>] [--port 8787]
```

exit code: `0` OK ／ `1` 使用法・未定義名・内部エラー（状態は変更されない）／ `2` ゲートブロック・見出し不一致・検証不合格・WIP 違反 ／ `3` ループ上限到達。

## 迷ったときの判断

| こう考えたら | 実際は |
|--------------|--------|
| 「このステップは自明だから飛ばそう」 | ステップ省略禁止。ゲートが未完了としてブロックする。 |
| 「知識は前に読んだから見出しだけ申告しよう」 | 見出しは実ファイルと厳密一致が必要。read せずに通す手段はない。 |
| 「状態 JSON を直接直した方が早い」 | 手書き禁止。必ず `workflow-state.cjs` 経由（スキーマ自己検証がある）。 |
| 「承認は取れたことにして進めよう」 | 承認はユーザーの言葉が根拠。取れるまで `approve` しない。 |
| 「フックにブロックされたので別の方法で委譲しよう」 | ブロック理由（未読・未承認など）を解消するのが唯一の道。 |
| 「コードは書けた。動くはずだから完了にしよう」 | 完了の根拠は実行結果。`verify` / `work-verify` を実行して合格させる。 |
| 「検証が落ちたのでテストを緩めて通そう」 | 検証を弱めるのは禁止。ログと「対処」を読んで実装を直す。 |
| 「自分でレビューしたから checker は省略しよう」 | 作った人は自分に甘い。別の文脈の checker に確かめさせ、判定を記録する。 |
| 「ついでにこっちの機能も進めておこう」 | WIP=1。1 件を passing にしてから次へ（ついでのリファクタリングも検証済みの範囲を壊す）。 |
| 「コンテキストが少ないから急いで終わらせよう」 | 焦ると検証を飛ばす。`handoff` を書いて区切り、新しいセッションで `resume` する。 |
