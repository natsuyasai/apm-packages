#!/usr/bin/env node
'use strict';
/**
 * PreToolUse hook（matcher: Agent）。サブエージェント委譲の直前に gate-check を自動実行し、
 * ゲート未充足の委譲をブロックする（exit 2 + 理由を stderr）。
 *
 * - 状態ファイル (.workflow-state.json) が存在する間だけ動く。無ければ素通り（通常作業は巻き込まない）。
 * - 過去の完了済み spec の状態ファイルが複数残っていても、mtime が最も新しい 1 件のみを「現在実行中」とみなす。
 * - その 1 件が既に終端（COMPLETE / ABORT）なら素通り。
 * - 内部エラー（依存未インストール等）は exit 1（非ブロック）で警告のみ。誤ブロックしない。
 *
 * 設定例は README.md の「フックの登録」を参照。
 */
const fs = require('fs');
const path = require('path');

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch (_) {
    return '';
  }
}

function main() {
  let input = {};
  const raw = readStdin();
  if (raw.trim()) {
    try {
      input = JSON.parse(raw);
    } catch (_) {
      input = {};
    }
  }
  const cwd = input.cwd || process.cwd();
  const cfg = require('./lib/devworkflow-config.cjs');
  const gate = require('./workflow-gate-check.cjs');

  const ctx = cfg.loadContext(cwd);
  const newest = cfg.allStates(ctx)[0];
  if (!newest) return 0; // 実行中のワークフローなし

  const state = cfg.readJson(newest.statePath);
  if (state.terminal) return 0; // 終端済みなら素通り

  const wf = cfg.loadWorkflow(state.workflow, cwd);
  const env = { ...wf, feature: state.feature, state, statePath: newest.statePath, specRoot: newest.specRoot };
  const phase = wf.def.phases.find((p) => p.name === state.current.phase);
  const target = state.current.step || (phase && phase.steps[0].name);
  if (!target) return 0;

  // 完了済みの現在ステップは「ステップ間」であって手戻りではない（noRework）。
  const res = gate.checkGate(env, state, target, { noRework: true });
  if (res.ok) return 0;

  gate.logBlock(env, 'hook', target, res.items);
  console.error(gate.formatBlock(env, target, res, '[devworkflow] サブエージェント委譲をブロックしました'));
  console.error('理由を解消してから委譲してください（着手は gate-check → start）。');
  return 2;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(`[devworkflow] hook 内部エラー（非ブロック）: ${e && e.message ? e.message : e}`);
  process.exitCode = 1;
}
