---
name: storybook-dev
description: "Storybook駆動でUI開発を行う（Story-Firstワークフロー）。UI/React コンポーネントを新規作成・修正するときに使う"
user-invocable: true
argument-hint: "開発対象のコンポーネント名や機能の説明"
---

# Storybook駆動UI開発

UI/フロントエンド/React開発を、Story を先に書く Story-First ワークフローで進める。

配置・テーマの切替方式・実行コマンド・参考にする既存 Story は、`CLAUDE.md`、`.storybook/`、`package.json` の scripts から確認する。以下は既定の例。

## ワークフロー

> Story・テストは対象コンポーネントと**同じディレクトリ**に隣り合わせて配置する（コロケーション。既存の規約があれば従う）。

### 既存コンポーネントの修正

1. 対象コンポーネントの既存 Story を確認する (`<Name>.stories.tsx`)
2. 必要に応じて新しい Story バリエーションを追加
3. Story の play function でインタラクションテストを記述
4. コンポーネントを修正
5. Story のテストを実行して確認

### 新規コンポーネントの作成

1. `component-create` スキルでテンプレートを生成
2. Story を先に書く
3. play function でユーザーインタラクションを定義
4. コンポーネントを実装して Story が動くようにする
5. テーマバリエーションがあるアプリでは、各テーマの Story を追加

## テーマバリエーション

アプリがテーマを切り替える仕組みを Story のデコレーターで再現する。次は `document.documentElement` の `data-theme` 属性で切り替える場合の例。

```tsx
function ThemeRoot({
  theme,
  children,
}: {
  theme: "light" | "dark";
  children: ReactNode;
}) {
  useEffect(() => {
    const el = document.documentElement;
    const prev = el.getAttribute("data-theme");
    el.setAttribute("data-theme", theme);
    return () => {
      if (prev === null) el.removeAttribute("data-theme");
      else el.setAttribute("data-theme", prev);
    };
  }, [theme]);
  return <>{children}</>;
}

export const DarkTheme: Story = {
  name: "ダークテーマ",
  decorators: [
    (Story) => (
      <ThemeRoot theme="dark">
        <Story />
      </ThemeRoot>
    ),
  ],
};
```

## play function

インタラクションのある Story には `play` を付ける。コールバックは `fn()` で渡し、呼び出しを検証する。

```tsx
play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText("テキスト")).toBeInTheDocument();
  await userEvent.click(canvas.getByRole("button"));
  await expect(args.onClick).toHaveBeenCalledTimes(1);
},
```

## テスト実行

Story のインタラクションテスト、単体テスト、Storybook の起動（目視確認）のコマンドは `package.json` から確認する。

## 落とし穴

- Storybook はアプリのグローバル CSS を自動では読み込まない。CSS カスタムプロパティを使う Story は、`.storybook/preview` かデコレーターでテーマ変数を読み込まないと未定義になる。
- `:focus-visible` の見た目は、プログラムからのフォーカスとマウスクリックで挙動が違う。マウスクリックでリングが出ないことの検証には、ブラウザの実クリックが必要になる。

## 関連

UI のスタイル・a11y（余白・文字サイズ・状態・フォーカスリング・当たり判定）は `ui-design-principles` スキルに従う。
