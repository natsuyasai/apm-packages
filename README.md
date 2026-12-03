# apm-packages

[APM (Agent Package Manager)](https://github.com/microsoft/apm) のパッケージ置き場です。
`packages/<名前>/` が 1 パッケージで、それぞれ個別にバージョンを持ちます。

## パッケージ一覧

| パッケージ                                          | 内容                                                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [devworkflow](packages/devworkflow/apm.yml)         | 多フェーズ開発フローをゲート検証付きで実行するスキル                                                 |
| [spec-driven-dev](packages/spec-driven-dev/apm.yml) | EARS・Gherkin 仕様を起点に、要求明確化から委譲実装・テスト・PR 作成まで進める開発フロー（12 スキル） |
| [session-handoff](packages/session-handoff/apm.yml) | 次のセッションへの引き継ぎファイルを生成する `handoff` スキル                                        |
| [react-ui](packages/react-ui/apm.yml)               | React + SCSS の UI 向け。`component-create` / `storybook-dev` / `ui-design-principles`               |

spec-driven-dev / session-handoff / react-ui も `claude` ターゲット専用で、互いに依存しないので必要なものだけ入れられます。

```powershell
apm install C:\Users\fuku\Desktop\apm-packages\packages\spec-driven-dev -t claude
```

```powershell
apm install C:\Users\fuku\Desktop\apm-packages\packages\session-handoff -t claude
```

```powershell
apm install C:\Users\fuku\Desktop\apm-packages\packages\react-ui -t claude
```

## spec-driven-dev の使い方

- 入口は `/feature-development-flow`（機能追加・挙動変更）と `/bug-fix-flow`（不具合修正）です。
- 利用先の `.gitignore` に `docs/specs/` と `tmp/` を追加します（仕様と作業ファイルはコミットしない前提です）。
- 基点ブランチ（既定 `develop`）、置き場、サブエージェントのモデルなどの既定値は `feature-development-flow` の「プロジェクト設定」にあります。違う場合は利用先の `CLAUDE.md` に書くと、そちらが優先されます。
- ビルド・テストのコマンドは固定していません。`check-creation` が利用先の `CLAUDE.md`・CI 定義・ビルド設定から特定します。
- devworkflow とは独立しています。ゲートをスクリプトで強制したい場合は devworkflow を使います。

## インストール（devworkflow）

利用先プロジェクトのルートで実行します（devworkflow は `claude` ターゲット専用です）。

```powershell
apm install C:\Users\fuku\Desktop\apm-packages\packages\devworkflow -t claude
```

devworkflow は Node.js 18 以上が必要です。インストール後に一度だけ依存を入れます。

```powershell
npm install --prefix .claude/skills/devworkflow
```

## 注意（devworkflow）

- 配置先の `.claude/skills/devworkflow/` は APM の出力です。再インストールで上書きされる可能性があるため、直接編集せず、本リポジトリ側を直します。
- 自分のワークフローはスキルの外に置きます。プロジェクトルートに `devworkflow.config.yaml` を作り、`workflowsDir` を指定します。

## devworkflow のフック

インストールすると、サブエージェント委譲の直前に gate-check を実行する PreToolUse フック（matcher: `Agent|Task`）が `.claude/settings.json` に登録されます。スキル内の README にある手動の「フックの登録」は不要です（両方登録すると二重に実行されます）。

- 実行中のワークフロー（状態ファイル）が無ければ何もブロックしません。
- ブロックが効くのは `npm install` を済ませた後です。依存が無い場合は警告のみで素通りします。
- フックはプロジェクト内の `.claude/skills/devworkflow/` を参照します。`-g`（ユーザー全体）インストールには対応していません。
- 利用先の `apm.yml` に `executables:` ブロックがある場合は、`apm approve` で承認するまで登録されません（APM のドキュメントによる。未検証）。

## パッケージの追加

1. `packages/<名前>/` で `apm init -y --name <名前>` を実行します。
2. `packages/<名前>/.apm/skills/<スキル名>/SKILL.md` などに中身を置きます。
3. 一時フォルダに `apm install` して動作を確認します。
