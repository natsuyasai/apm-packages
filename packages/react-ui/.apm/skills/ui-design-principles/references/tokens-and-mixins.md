# トークンとミキシンの雛形

デザイントークンがまだ無いプロジェクト向けの雛形。既にある場合はこちらに置き換えず、既存の定義を使う。配置場所の例は `src/styles/`。

## `_tokens.scss`

Storybook はアプリのグローバル CSS を自動では読み込まないため、寸法のトークンは CSS カスタムプロパティではなく SCSS 変数で持つ。

```scss
// スペーシング（4px 基準・すべて 0.25rem の倍数）
$space-1: 0.25rem; // 4px
$space-2: 0.5rem; // 8px
$space-3: 1rem; // 16px
$space-4: 1.5rem; // 24px
$space-5: 2rem; // 32px
$space-6: 3rem; // 48px
$space-7: 4rem; // 64px

$radius-sm: 0.25rem;
$radius-md: 0.5rem;
$radius-lg: 0.75rem;

$font-size-xs: 0.75rem; // 12px（最小）
$font-size-sm: 0.8125rem; // 13px（密度の高い UI の本文）
$font-size-md: 0.875rem;
$font-size-base: 1rem;
$font-size-lg: 1.125rem;
$font-size-xl: 1.25rem;

$duration-fast: 150ms;
$duration-base: 200ms;

$tap-target-min: 2.75rem; // 44px（タッチ端末）
$tap-target-comfortable: 3rem; // 48px（推奨）
$focus-ring-width: 0.125rem;
$focus-ring-offset: 0.125rem;
```

## `_mixins.scss`

`--color-accent` はプロジェクトの配色トークン名に置き換える。タッチ端末の判定は、ここではルート要素の `data-platform` 属性を使う。属性を持たないアプリでは `@media (pointer: coarse)` に置き換える。

```scss
@use "tokens" as t;

// 使い方: &:focus-visible { @include m.focus-ring; }
@mixin focus-ring {
  outline: t.$focus-ring-width solid var(--color-accent);
  outline-offset: t.$focus-ring-offset;
}

// 使い方: @include m.transition-base(color, background-color);
@mixin transition-base($props...) {
  transition-property: $props;
  transition-duration: t.$duration-fast;
  transition-timing-function: ease;
}

// タッチ端末のみ当たり判定を 44px 以上にする。固定高さのバーの中では使わない
// :global は CSS Modules 内でのみ有効
@mixin touch-tap-target($min: t.$tap-target-min) {
  :global([data-platform="android"]) & {
    min-height: $min;
    min-width: $min;
  }
}

// 隣り合うボタン列の間隔をタッチ端末で 8px 以上にする
@mixin touch-button-gap($gap: t.$space-2) {
  :global([data-platform="android"]) & {
    gap: $gap;
  }
}

// 画面には出さず、支援技術にだけ伝える（状態の印に添える文言など）
@mixin visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

// ホバーできる端末（マウス等）にだけ効かせる
// 使い方: @include m.hover-capable { &:hover { ... } }
@mixin hover-capable {
  @media (hover: hover) {
    @content;
  }
}
```

## グローバル CSS に置くもの

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```
