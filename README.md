# apm-packages

[APM (Agent Package Manager)](https://github.com/microsoft/apm) のパッケージ置き場です。
`packages/<名前>/` が 1 パッケージで、それぞれ個別にバージョンを持ちます。

## パッケージ一覧

| パッケージ | 内容 |
|------------|------|
| [devworkflow](packages/devworkflow/apm.yml) | 多フェーズ開発フローをゲート検証付きで実行するスキル |

## インストール

利用先プロジェクトのルートで実行します（`-t` は使うツールに合わせます）。

```powershell
apm install C:\Users\fuku\Desktop\apm-packages\packages\devworkflow -t claude
```

devworkflow は Node.js 18 以上が必要です。インストール後に一度だけ依存を入れます。

```powershell
npm install --prefix .claude/skills/devworkflow
```

上のパスは `-t claude` の場合です。他のターゲットでは配置先が変わります（例: `.agents/skills/devworkflow`）。`claude` 以外は未検証です。

## 注意（devworkflow）

- 配置先の `.claude/skills/devworkflow/` は APM の出力です。再インストールで上書きされる可能性があるため、直接編集せず、本リポジトリ側を直します。
- 自分のワークフローはスキルの外に置きます。プロジェクトルートに `devworkflow.config.yaml` を作り、`workflowsDir` を指定します。
- 委譲直前の gate-check フック（PreToolUse）は本パッケージに含みません。使う場合はスキルの README の「フックの登録」に従います。

## パッケージの追加

1. `packages/<名前>/` で `apm init -y --name <名前>` を実行します。
2. `packages/<名前>/.apm/skills/<名前>/SKILL.md` などに中身を置きます。
3. 一時フォルダに `apm install` して動作を確認します。
