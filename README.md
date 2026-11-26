# apm-packages

[APM (Agent Package Manager)](https://github.com/microsoft/apm) のパッケージ置き場です。
`packages/<名前>/` が 1 パッケージで、それぞれ個別にバージョンを持ちます。

## パッケージ一覧

| パッケージ | 内容 |
|------------|------|
| [devworkflow](packages/devworkflow/apm.yml) | 多フェーズ開発フローをゲート検証付きで実行するスキル |

## インストール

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
2. `packages/<名前>/.apm/skills/<名前>/SKILL.md` などに中身を置きます。
3. 一時フォルダに `apm install` して動作を確認します。
