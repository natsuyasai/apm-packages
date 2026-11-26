# ワークフロー作成ガイド（AI 向け：ゼロから新規ワークフローを作る手順）

ユーザーが「こういう開発フローを回したい」と伝えたら、この手順で **対話しながら** `workflows/<新名>/` を作る。
修正（issue.md を踏まえた直し）も同じ手順の 4 から繰り返す。

先に読む: [../references/flow-control.md](../references/flow-control.md)（仕様の正本）／ [../references/cross-cutting-rules.md](../references/cross-cutting-rules.md)（対話ルール）。
記法の全タグは [devworkflow.example.yaml](devworkflow.example.yaml)、構造定義は `schema/devworkflow.schema.json`。

## 作る場所

- 既定: このスキルの `workflows/<新名>/`（内蔵）。
- スキルの外に置く場合: プロジェクトルートに `devworkflow.config.yaml`（`workflowsDir`）を作り、その配下に `<新名>/` を置く
  （[devworkflow.config.example.yaml](devworkflow.config.example.yaml)）。
- `_template/` は **コピー元であって編集・実行しない**。`_` で始まる名前は実行（init）できない。

## 手順

### 1. ヒアリング（質問で掘り下げる）

次を聞く（1 回に 1〜3 点。曖昧な点は推奨案を添えて確認）。分かっている項目は聞き直さない。

| 項目 | 例 |
|------|-----|
| ワークフロー名 | `feature-dev`, `bugfix`（英数字・`_`・`-`） |
| フェーズとステップ | 「要求整理 → 設計レビュー → 実装 → テスト」の 4 フェーズ。各フェーズのステップ |
| 各ステップの担当 | メインが自分でやる（`main`）／サブエージェントに任せる（`sub`） |
| 成果物と承認 | 何を作るか。ユーザー承認が要るもの（`required`）／不要なもの（`none`） |
| 検証コマンド | ビルド・起動確認・テスト・lint・全体フロー（E2E）のコマンド。**YAML の `verify` / `clean_state` に書く**（ハーネスが実行する）。使い方の説明は知識 md にも書く。スキル本体には書かない |
| 独立レビュー | どのステップで「作った人とは別の checker」に確かめさせるか（`checker`）。レビュー観点は knowledge md に |
| 初期化・既存プロジェクトか | 新規なら setup フェーズ（環境・テスト基盤・起動準備）を残す。既存で動く環境があるなら省略し、新規セッション・テストの 5 問に答えられるかだけ確認する |
| 分岐・手戻り | 条件で進め方が変わるか（モード）／レビュー不合格で前のフェーズに戻るか／反復の上限 |
| 作業ディレクトリ | 成果物を置く場所（`spec_root`）。既定は config の `specRoot` か `specs` |

### 2. 雛形をコピーして土台にする

```text
workflows/_template/  →  workflows/<新名>/        （_template 自体は編集しない）
```

コピー後、`devworkflow.yaml` の `name` を `<新名>`（ディレクトリ名と同じ）に直す。

### 3. 次を、ユーザーのプロジェクト向けに書き換える

- `devworkflow.yaml`
  - `name` ／ `initial_phase` ／ `phases[]`（フェーズ・ステップ構成）
  - ステップごとの `owner`（`main`/`sub`）、`sub` なら `delegate` と `agents`
    （最初は全部 `default-subagent` で組み、必要なフェーズだけ `dedicated`＝専用エージェントに昇格させる。専用定義のパスは YAML に固定しない）
  - `outputs`（`path` は `spec_root` 相対、`{feature}` が feature 名に展開される。`approval` は必須指定）
  - 必要なら `rules`（遷移・手戻り・終端 `COMPLETE`/`ABORT`）、`mode_decision`、`loop_limit`、`gate`
- `knowledge/**/*.md`: 各フェーズの作法・判断基準（プロジェクト固有の規約・検証コマンドはここに書く）
  - **common**（全体制御）→ **phase**（フェーズの全体像）→ **step**（作業単位）の 3 層。層ごとに「大枠 → 詳細」の段順で `knowledge.sequence` に並べる
  - 各 md は **先頭に `#` 見出し**を置く（`confirm-read` が実ファイルの先頭見出しとの厳密一致で読込を確認する）
  - 1 ファイルを短く保つ。今やるフェーズの知識だけ読めば足りる粒度にする

使い分けの基準:

| 書きたいこと | 置き場所 |
|--------------|----------|
| 順序・担当・機械検証したいこと | YAML |
| どう判断するか・どう書くか | knowledge md |
| どのワークフローでも共通の仕組み | スキル本体（`references/`）— ここには書かない |

### 3b. 検証・レビュー・clean state の設計（完了の根拠を実行結果にする）

- **`verify`**: 完了の判定に使うコマンドを、`level` 順（`static`: lint・型 → `behavior`: テスト・起動 → `system`: 全体フロー）に並べる。各項目に `fix`（失敗時の直し方）を書く（何をどう直すかが分かるメッセージにする）。
  単体テストだけでは、つないだときの不具合を見逃す。cross-component の変更があるワークフローでは `system` レベルを必ず入れる。
- **アーキテクチャ境界・禁止事項**は文書に書くだけでなく、`verify`（lint・テスト）か `clean_state.forbid`（禁止パターン）にして**実行可能な規則**にする。レビューで繰り返し出る指摘は、規則に昇格させる。
- **`checker`**: レビュー対象のステップに、`delegate` とは別の `agents` 名を付ける。レビュー観点（採点基準）は knowledge md に書き、checker には成果物・要求・検証証拠だけを渡させる。
- **`clean_state`**: build / tests / startup の 3 つの `dimension` を最低限定義し、デバッグコード等の取り残しは `forbid` で検出する。`forbid.paths` は実在するディレクトリを書く。
- **contract（作業契約）**: 実装の前に範囲・完了基準・除外を承認させるステップを置く。検証コマンド付きで作業項目（`work-add --verify`）に登録させる。
- コマンドの `<...>` プレースホルダーが 1 つでも残っていると、`verify` は実行を拒否する。コピー後に必ず置換する。

### 4. 静的検証と知識ロード順の確認

```text
node <skill>/scripts/validate-workflow.cjs --workflow <新名>
node <skill>/scripts/workflow-context.cjs --workflow <新名> --phase <フェーズ> --step <ステップ> --list-knowledge
```

- validate が OK になるまで直す。NG の内容（参照切れ・遷移先・delegate / checker 突合・知識パス実在 など）は 1 件ずつ解消する。
- 警告（未置換のプレースホルダー・verify/checker の無い委譲ステップ・clean_state の観点欠落・知識 md の肥大化）も読み、意図がなければ解消する。
- list-knowledge で「他のフェーズの知識が混ざっていないこと」「段順が意図どおりか」を目視確認する。

### 5. ユーザーに報告する

作ったもの（フェーズ・ステップ構成、担当、承認が必要な成果物、書いた knowledge の一覧）と、
**一度動かして問題を `issue.md` に書き溜める**ことをユーザーに案内する。

## 修正の回し方（issue.md）

実際に 1 回走らせると、「知識の粒度が粗い」「ゲートが厳しすぎ/緩すぎ」「フェーズ分割が実態に合わない」といった気づきが必ず出る。

1. ユーザーが発生した問題を `issue.md` に書き溜める（粒度は粗くてよい。フェーズごとに箇条書き）。
2. `issue.md` を渡されたら、該当する `devworkflow.yaml` / `knowledge/**/*.md` を直し、上の手順 4 で再検証する。
3. これを数回繰り返して、ユーザーのプロジェクトに馴染むワークフローへ育てる。

コツ: 最初から完璧を狙わない。`_template` のまま一度動かし、ズレを `issue.md` に出し切ってから直す方が早い。
エージェントも最初は全ステップ「既定サブエージェント」で組み、必要なフェーズだけ専用エージェントに昇格させる。
