# ハーネスエンジニアリングの観点での不足点と改善（devworkflow）

対象: Learn Harness Engineering（講義 1〜14・テンプレート・コード例）を基準に、改善前の devworkflow を点検した結果と、実施した修正。
原則と部品の対応は [references/harness-principles.md](references/harness-principles.md)。

## 改善前の評価（すでにできていたこと）

| 観点 | 状況 |
|------|------|
| 指示の段階ロード・読込確認（講義 3・4） | ◎ 3 層の遅延ロード、見出しの厳密照合、段順検証 |
| 状態の永続化・セッション再開（講義 5） | ○ 状態ファイルと読み直しの手順はある |
| ゲートによる順序強制・承認・反復上限（講義 7・9・13） | ○ ゲート、承認、`loop_limit` |
| 手戻り・遷移・共有状態（講義 14） | ○ rules・手戻り・状態ファイル |

## 不足点と修正

重大度: **高**＝信頼性の根幹に関わる欠落 ／ **中**＝品質を大きく左右する ／ **低**＝あると良い。

| # | 不足点（根拠） | 重大度 | 修正内容 | 実装 |
|---|----------------|:------:|----------|------|
| G1 | **完了が自己申告に近い**。ゲートは「成果物の実在＋承認」しか見ず、動くかどうかを誰も実行しない（検証ギャップ。講義 1・9・10） | 高 | ステップに `verify`（検証コマンド）を追加。**ハーネスが実行**して証拠を記録し、`complete` が合格証拠を要求。レベル順（static→behavior→system）で、下位が落ちたら上位は実行しない。未置換のプレースホルダーのコマンドは実行拒否 | `verify` コマンド、`devworkflow-runner.cjs`、スキーマ `check` |
| G2 | **作る人と確かめる人が分かれていない**（自己評価の甘さ。講義 9・13・14） | 高 | ステップに `checker`（`delegate` と別の agents 名）を追加。`review` コマンドで判定を記録し、`complete` が pass 判定を要求。検証より古い判定は無効（検証後に再レビュー）。`validate` が checker==delegate を拒否 | `review` コマンド、gate の `completionReasons` |
| G3 | **作業項目が自由記述で、状態をエージェントが自己申告できた／WIP 制限なし**（講義 7・8） | 高 | `work_steps` を「振る舞い＋検証コマンド＋状態」の三つ組に。**passing になれるのは `work-verify` の合格のみ**。同時 active は 1 件（WIP=1。違反は exit 2）。ステップに紐づけて、解決前の `complete` / `finish` をブロック。VCR 表示 | `work-add/start/verify/block/drop/commit` |
| G4 | **終了時の clean state を検証していない**（講義 12）。`finish` は全ステップ完了しか見ない | 高 | `cross_cutting.clean_state`（ビルド・テスト・起動経路のコマンドと、デバッグコード等の禁止パターン走査）を追加。`finish` が必ず実行して合格を要求。`clean-check` で単独実行。存在しない走査パスは違反扱い（黙って合格させない） | `clean-check`、`finish`、スキーマ `clean_state` |
| G5 | **セッションをまたぐ「なぜ」と「次の一手」が残らない**（講義 5）。再開は状態を読むだけ | 高 | `decide`（決定ログ）、`handoff`（状態から自動生成する引き継ぎ: 完了・進行中・壊れている/未検証・次の一手）、`resume`（新セッションの再開表示）。「コンテキスト 6 割で区切る」運用を明記 | `decide` / `handoff` / `resume` |
| G6 | **ブロックメッセージが「何が悪いか」だけ**（講義 9・10: エージェント向けのメッセージは直し方まで書く） | 中 | 全ブロックに「対処」（実行すべきコマンド・直し方）を併記。検証失敗は出力末尾・ログのパス・YAML の `fix` を表示。ヒント中の `<p>`/`<s>` は実際の名前に置換 | gate の `HINTS`、`formatBlock` |
| G7 | **初期化フェーズ・起動準備がテンプレートに無い**（講義 6） | 中 | `_template` に setup フェーズ（readiness）を追加。起動準備コマンドとスモークテストを `verify` で実行し、「新規セッション・テストの 5 問」への答えの場所を成果物にする | `_template` setup |
| G8 | **作業契約（sprint contract）が無い**（講義 11）。範囲・完了基準・除外の合意がない | 中 | impl の先頭に contract ステップ（範囲・完了基準・除外を承認）。検証コマンド付きで作業項目に登録させる | `_template` contract |
| G9 | **指示ファイルの肥大化への対策が無い**（講義 4） | 中 | `validate-workflow` が、知識 md の行数（既定 150）と 1 ステップで読む知識の合計行数（既定 400）を警告。しきい値は config の `lint` で変更可。横断ルールに「規則を足す前に md へ」を追記 | `lintKnowledge` |
| G10 | **どのゲートが効いているか分からない**（講義 1 の診断ループ・2・12 の部品の見直し） | 中 | ブロックを `.workflow-blocks.jsonl` に追記し（状態は変更しない）、`metrics` でカテゴリ別に集計。VCR・反復・所要も表示。月 1 回の部品見直しの手順を明記 | `metrics`、`logBlock` |
| G11 | 横断ルールに、完了の根拠・generator/evaluator 分離・WIP=1・コンテキスト不安・隠れたコスト・ハーネス見直しが無い（講義 5・9・12・13） | 中 | `cross-cutting-rules.md` を全面改訂。`harness-principles.md` を新設 | docs |
| G12 | 検証負債の警告が無い: 検証コマンドが 1 つも無いワークフロー・委譲ステップなのに verify/checker が無い構成・clean_state の観点欠落 | 低 | `validate-workflow` の警告に追加 | `designWarnings` |

## 意図的に対応しなかったもの

並列・worktree 分離、時間／イベント駆動ループ、分散トレース、知識の陳腐化の自動検出、checker の独立性の機械的証明、実世界の正解（アンカー）の自動取得。
理由と代替は [references/harness-principles.md](references/harness-principles.md) の末尾。

## 検証

一時プロジェクト（`wf/demo` = `_template` のプレースホルダーを実コマンドに置換）で次を実行して確認した。手順は [maintenance-guide.md](maintenance-guide.md) の回帰確認。

- `verify`: 未実行・不合格・合格、レベル順の SKIP、プレースホルダー拒否、`complete` のブロック／通過
- `review`: checker 以外の `--by` 拒否、検証前のレビュー拒否、fail 判定でのブロック、検証後の再レビュー要求
- 作業項目: `--verify` 必須、プレースホルダー拒否、WIP=1 違反（exit 2）、検証不合格で active のまま、合格で passing、passing 前の commit 紐づけ拒否、紐づく項目の未解決で `complete` ブロック
- `finish` が clean state（失敗するテスト＋禁止パターン）で exit 2、解消後に通過
- `decide` / `handoff` / `resume` / `metrics`、フックのブロックログ、手戻りで証拠・判定がリセットされること
- 既存機能の回帰（知識の段順・手戻り・ループ上限・状態不変・フック・ダッシュボード API）
