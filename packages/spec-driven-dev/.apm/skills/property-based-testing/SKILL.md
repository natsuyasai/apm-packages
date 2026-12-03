---
name: property-based-testing
description: "アプリ開発フローのフェーズ4。実装完了後、仕様が明確かつ対応コードから実装可能ならプロパティベーステストを作成する（TS=fast-check / Rust=proptest / Kotlin=kotest-property）"
user-invocable: true
argument-hint: "プロパティテストの対象"
---

# プロパティベーステスト（フェーズ4）

実装完了後、対象が以下の**両方**を満たす場合に限り、対応する言語のライブラリでプロパティベーステストを作成する。

- 仕様が明確である（満たすべき性質を言語化できる）
- 対応コードの内容からその性質を実装・検証可能である

満たさない場合はこのフェーズをスキップし、フェーズ5へ進む（無理に作らない）。

| 言語       | ライブラリ        |
| ---------- | ----------------- |
| TypeScript | `fast-check`      |
| Rust       | `proptest`        |
| Kotlin     | `kotest-property` |

上記以外の言語では、その言語で定着しているプロパティテストライブラリを使う。実行コマンドはプロジェクトの `CLAUDE.md` と設定ファイルから特定する。依存を追加する場合は、開発依存として追加する。

## 適用判断

```dot
digraph judge {
  rankdir=TB;
  "仕様が明確に言語化できる?" [shape=diamond];
  "コードからその性質を検証可能?" [shape=diamond];
  "プロパティテストを作成" [shape=box];
  "スキップしてフェーズ5へ" [shape=box];

  "仕様が明確に言語化できる?" -> "スキップしてフェーズ5へ" [label="no"];
  "仕様が明確に言語化できる?" -> "コードからその性質を検証可能?" [label="yes"];
  "コードからその性質を検証可能?" -> "スキップしてフェーズ5へ" [label="no"];
  "コードからその性質を検証可能?" -> "プロパティテストを作成" [label="yes"];
}
```

## 向いている対象（例）

- 入出力に不変条件・対称性がある純粋関数（例: 変換と逆変換の往復で元に戻る = ラウンドトリップ）
- 入力の範囲が広く、例示ベースでは網羅しづらいロジック（パース、正規化、座標計算、URL判定）
- 冪等性・可換性・境界条件などの性質を持つ純粋関数

## 配置・命名・書き方（言語別）

### TypeScript（fast-check）

- 配置: 対象ソースと同じディレクトリ（コロケーション。既存の規約があれば従う）
- 命名: `<name>.property.test.ts`（プロパティテストだけを絞って実行できる）

```typescript
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { targetFunction } from "./target"; // 対象に置き換える

describe("対象 プロパティ", () => {
  it("満たすべき性質を1文で表現する", () => {
    fc.assert(
      fc.property(fc.array(fc.integer()), (input) => {
        expect(/* ... */).toBe(/* ... */);
      }),
    );
  });
});
```

### Rust（proptest）

- 配置: 対象モジュールの `#[cfg(test)]` 内（既存のテストモジュール配下に `mod properties` を作る）
- 依存: `Cargo.toml` の `[dev-dependencies]` に `proptest = "1"`
- 実行: `cargo test <フィルタ>`

```rust
mod properties {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #[test]
        fn 性質を表す名前(input in any::<String>()) {
            // 常に成り立つ不変条件を prop_assert! / prop_assert_eq! で検証
            prop_assert!(/* ... */);
        }
    }
}
```

### Kotlin（kotest-property）

- 依存: `testImplementation("io.kotest:kotest-property:<版>")`。kotest 5.x は JVM 1.8 互換、6.x は JVM 11 以上が必要なので、プロジェクトの jvmTarget に合わせて選ぶ
- 既存テストが JUnit4 の場合は kotest ランナーを使わず、JUnit4 の `@Test` から `runBlocking { forAll(...) }` を呼ぶ

```kotlin
import io.kotest.property.Arb
import io.kotest.property.arbitrary.string
import io.kotest.property.forAll
import kotlinx.coroutines.runBlocking
import org.junit.Test

class XxxPropertyTest {
  @Test
  fun `性質を表す名前`(): Unit = runBlocking {
    forAll(Arb.string()) { s -> /* Boolean を返す不変条件 */ true }
  }
}
```

## 共通の心得

- 性質（プロパティ）を1つずつ明確に表現する
- 失敗時に最小反例（shrink）が出るので、反例が出たら仕様と実装のどちらが正しいかを検討する

## 完了条件

- 対象の満たすべき性質がプロパティテストとして表現され、該当言語のテストコマンドが通る
- 適用対象がない場合は、その判断を明示してスキップする

完了したらフェーズ5（`check-creation`）へ進む。

## 禁止事項

- 仕様が曖昧なまま無理にプロパティテストをでっち上げること
- 実装をそのままなぞるだけ（性質を検証していない）のテストにすること
