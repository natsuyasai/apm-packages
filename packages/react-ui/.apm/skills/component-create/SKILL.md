---
name: component-create
description: "プロジェクト規約に準拠したReactコンポーネント一式（本体・スタイル・テスト・Story）を作成する"
user-invocable: true
argument-hint: "コンポーネント名（PascalCase）"
---

# Reactコンポーネント作成

React コンポーネント一式を作成します。

## 最初に規約を確認する

`CLAUDE.md` と既存コンポーネント 2〜3 個を読み、次を確認する。**以下のテンプレートと違う場合は、プロジェクトの現状に合わせる。**

- 配置先ディレクトリと、Story・テストを隣に置くか（コロケーション）
- スタイルの方式（CSS Modules / SCSS / CSS-in-JS / ユーティリティクラス）
- エクスポートの書き方、バレル（`index.ts`）を作るか
- import エイリアスと import 順の規約
- テスト基盤と Storybook の有無・版（無ければ該当ファイルは作らない。導入はユーザーに確認する）

## 作成するファイル

`$ARGUMENTS` というコンポーネント名で以下を作成（既定はコロケーション）:

1. `src/components/$ARGUMENTS/$ARGUMENTS.tsx` — コンポーネント本体
2. `src/components/$ARGUMENTS/$ARGUMENTS.module.scss` — CSS Modules
3. `src/components/$ARGUMENTS/$ARGUMENTS.test.tsx` — 単体テスト
4. `src/components/$ARGUMENTS/$ARGUMENTS.stories.tsx` — Storybook Story

## テンプレート

### 1. コンポーネント本体 (`$ARGUMENTS.tsx`)

```tsx
import React from "react";
import styles from "./$ARGUMENTS.module.scss";

interface $ARGUMENTSProps {
  // propsをここに定義
}

export const $ARGUMENTS: React.FC<$ARGUMENTSProps> = (props) => {
  return <div className={styles.container}>{/* コンポーネントの内容 */}</div>;
};
```

### 2. CSS Modules (`$ARGUMENTS.module.scss`)

```scss
.container {
  // スタイル定義
}
```

### 3. 単体テスト (`$ARGUMENTS.test.tsx`)

```tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { $ARGUMENTS } from "./$ARGUMENTS";

describe("$ARGUMENTS", () => {
  it("正しくレンダリングされる", () => {
    render(<$ARGUMENTS />);
    // 検証
  });
});
```

### 4. Storybook Story (`$ARGUMENTS.stories.tsx`)

import 元は Storybook の版とビルダーで異なる。既存の Story に合わせる。

```tsx
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { $ARGUMENTS } from "./$ARGUMENTS";

const meta: Meta<typeof $ARGUMENTS> = {
  title: "Components/$ARGUMENTS",
  component: $ARGUMENTS,
  parameters: { layout: "centered" },
  args: {
    // デフォルトの props（コールバックは fn() を使う）
  },
};

export default meta;
type Story = StoryObj<typeof $ARGUMENTS>;

export const Default: Story = {
  name: "デフォルト",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // インタラクションテストを記述
    void canvas;
  },
};
```

テーマバリエーションの作り方は `storybook-dev` スキルを参照。

## アクセシビリティ

新規コンポーネントでは a11y 警告を残さない。以下を確認:

- [ ] インタラクティブ要素には適切な role / `tabIndex` / キーボードハンドラがある（可能なら `button` などの標準要素を使う）
- [ ] ボタンやリンクにはアクセシブルな名前（`aria-label` 等）がある
- [ ] フォーム要素には label が関連付けられている
- [ ] 画像・アイコンには代替テキストがある

スタイル（余白・文字サイズ・hover / focus-visible / disabled 状態・当たり判定・ダイアログ a11y）は `ui-design-principles` スキルに従う。

## 完了後

プロジェクトのフォーマット・型チェック・Lint・テスト（Story のインタラクションテストを含む）を通す。品質チェック用のスキル（`check-creation` など）が導入されていれば使う。
