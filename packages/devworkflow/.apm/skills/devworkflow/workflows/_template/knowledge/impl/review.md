# review: 独立レビューと修正

作った人（implementer）は自分の出来を甘く評価する。確かめるのは **別の checker**（YAML の `checker`）。
checker は「褒める」のではなく「問題を見つける」ために動く。見つけられなかった場合は、見落としを疑う。

## checker に渡すもの（checker は会話の文脈を持たない）
- contract（範囲・完了の基準・除外）、plan、要求と受け入れ基準
- 実装の差分と `implementation-notes.md`
- 最新の `verify` の証拠（`evidence/` のログ）。**実行結果を根拠にさせる**

## checker のレビュー観点（コピー後にプロジェクトの観点へ具体化する）
- 要求（R-n）と受け入れ基準を満たしているか。境界条件・異常系が抜けていないか
- contract の除外に触れていないか。plan にない変更が混ざっていないか
- テストが意味のあることを検証しているか（通すためだけの形骸化したテストではないか）
- 既存の規約・アーキテクチャ境界に沿っているか

## 判定の書式（`{feature}/review.md`）
```markdown
## 総合判定
pass / fail

## 指摘
### 1. [重大|中|軽微] 指摘タイトル
- 場所: ファイル:行
- 根拠: 何が・なぜ問題か（実行結果・ログを引用）
- 修正案: どう直すか
```

## 進め方
1. checker に独立レビューさせ、結果を `review.md` に書く。
2. 判定を記録する: `review --step review --verdict pass|fail --by <checker> --note "<要約>"`。
3. fail なら implement に差し戻し、修正後に `verify` → 再レビュー。差し戻しのたびに `loop-incr --counter review_fix` を実行する。
4. 上限（exit 3）に達したら、残件を `review.md` に明記し、ユーザーに判断を仰ぐ（上限を勝手に上げない）。
