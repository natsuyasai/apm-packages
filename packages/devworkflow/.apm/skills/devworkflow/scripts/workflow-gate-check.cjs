#!/usr/bin/env node
'use strict';
/**
 * 遷移可否の決定論検証（読み取り専用）。
 *
 *   node scripts/workflow-gate-check.cjs --feature <f> --to <step|COMPLETE|ABORT> [--workflow <名>]
 *   exit 0 = 遷移可 / exit 2 = ブロック（理由と対処を stderr に列挙） / exit 1 = 使用法・内部エラー
 *
 * 検証するのは「機械的に検証できること」だけ:
 *   前ステップの完了記録 / 必須成果物の実在・承認 / 検証コマンドの合格証拠 / checker の pass 判定 /
 *   作業項目の解決 / 遷移順序 / 知識読込の網羅性と段順 / 実行中ワークフロー名と YAML の一致
 * 文言の内容判断（観点をすべて検討したか等）は AI の責務でここでは見ない。
 *
 * ブロック理由は {cat, msg} で持ち、カテゴリごとに「どう直すか」の対処ヒントを添える
 * （エージェントが人手を介さず自己修正できるように）。
 */
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/devworkflow-config.cjs');
const ctxlib = require('./workflow-context.cjs');

const SCOPE_RANK = { common: 0, phase: 1, 'phase/step': 2 };
const BLOCK_LOG = '.workflow-blocks.jsonl';

const R = (cat, msg) => ({ cat, msg });
const stateOf = (state, name) => state.steps.find((s) => s.name === name);
const condMet = (state, cond) => state.mode_results[cond.variable] === cond.equals;

/** カテゴリ → 対処ヒント。{wf} {f} は実行中の workflow / feature に置換される。 */
const HINTS = {
  'knowledge-unread': '知識を順に読む: node <skill>/scripts/workflow-context.cjs --workflow {wf} --phase <p> --step <s> --list-knowledge --feature {f} の出力順に read → workflow-state.cjs confirm-read（表示された --phase / --step も渡す）',
  'knowledge-order': '段順どおり（common → phase → phase/step）に読み直して confirm-read し直す（再確認は末尾に記録し直される）',
  'step-incomplete': '先行ステップを start → 実行 → complete する（ステップを飛ばさない）',
  'output-missing': '成果物を YAML の outputs[].path に作成してから complete する',
  'output-unapproved': 'ユーザーに成果物を示して承認を求め、承認の言葉を得てから workflow-state.cjs approve --feature {f} --step <s>（AI の自己判断で承認しない）',
  'evidence-missing': 'ハーネスに検証を実行させる: node <skill>/scripts/workflow-state.cjs verify --feature {f} --step <s>（失敗したら出力のログと対処を読んで修正し、再実行）',
  'review-missing': '作った人とは別の checker（YAML の checker）に、成果物と検証証拠を渡して独立レビューさせ、結果を workflow-state.cjs review --feature {f} --step <s> --verdict pass|fail --by <checker> で記録する',
  'work-unresolved': '作業項目を work-start → 実装 → work-verify で passing にする（やらない項目は理由つきで work-drop）',
  transition: 'rules の next / mode_results を確認する。手戻りなら遷移元フェーズに着手済みであること',
  'gate-file': '必須ファイルを spec_root 配下に作成する',
  other: null,
};

/** 同じカテゴリのヒントは 1 回だけ出す。 */
function hintsFor(items, state) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (seen.has(it.cat) || !HINTS[it.cat]) continue;
    seen.add(it.cat);
    out.push(HINTS[it.cat].split('{wf}').join(state.workflow).split('{f}').join(state.feature));
  }
  return out;
}

/** 現在のモード結果で有効な遷移先フェーズ名（または COMPLETE/ABORT）。rules 省略時は定義順の次、最後なら COMPLETE。 */
function nextTargets(def, pi, state) {
  const p = def.phases[pi];
  if (p.rules && p.rules.length) return p.rules.filter((r) => !r.when || condMet(state, r.when)).map((r) => r.next);
  return [pi + 1 < def.phases.length ? def.phases[pi + 1].name : 'COMPLETE'];
}

/** step 以降（同じかそれ以降に着手されたもの）を未着手へ戻した複製を返す。手戻り（完了済みステップへの再着手）用。 */
function resetFrom(def, state, stepName) {
  const next = JSON.parse(JSON.stringify(state));
  const target = stateOf(next, stepName);
  const fromSeq = target.started_seq == null ? 0 : target.started_seq;
  const resetNames = new Set();
  for (const s of next.steps) {
    if (s.name === stepName || (s.status !== 'pending' && s.started_seq != null && s.started_seq >= fromSeq)) resetNames.add(s.name);
  }
  const resetPhases = new Set();
  for (const p of def.phases) {
    if (resetNames.has(p.steps[0].name)) resetPhases.add(p.name);
  }
  // 手戻り前の知識確認は無効（再読が必要）。ただし、そのステップの完了（未完了なら着手）より後に確認した記録は
  // 手戻りに備えて読み直したものなので残す。
  const refOf = {};
  for (const s of next.steps) refOf[s.name] = s.completed_at || s.started_at || '';
  const phaseRef = {};
  for (const p of def.phases) phaseRef[p.name] = refOf[p.steps[0].name];
  for (const s of next.steps) {
    if (!resetNames.has(s.name)) continue;
    s.status = 'pending';
    s.gate_checks_passed = false;
    s.outputs_approved = {};
    s.agent = null;
    s.evidence = null;
    s.review = null;
    s.started_seq = null;
    s.started_at = null;
    s.completed_at = null;
    const ent = ctxlib.findStep(def, s.name);
    if (ent && ent.step.loop_limit) delete next.loop_counters[ent.step.loop_limit.counter];
  }
  next.reads_confirmed = next.reads_confirmed.filter((r) => {
    if (r.scope === 'phase/step') return !resetNames.has(r.step) || r.confirmed_at > refOf[r.step];
    if (r.scope === 'phase') return !resetPhases.has(r.phase) || r.confirmed_at > phaseRef[r.phase];
    return true;
  });
  return { state: next, resetSteps: [...resetNames] };
}

function outputReasons(env, state, stepDef) {
  const reasons = [];
  const st = stateOf(state, stepDef.name);
  for (const out of stepDef.outputs || []) {
    const rel = cfg.expandFeature(out.path, env.feature);
    if (!fs.existsSync(path.join(env.specRoot, rel))) {
      reasons.push(R('output-missing', `成果物が実在しません: ${rel}（step=${stepDef.name}）`));
      continue;
    }
    if (out.approval === 'none') continue;
    if (out.approval_optional_when && condMet(state, out.approval_optional_when)) continue;
    if (!st || !st.outputs_approved[out.path]) reasons.push(R('output-unapproved', `成果物が未承認です: ${rel}（step=${stepDef.name}）`));
  }
  return reasons;
}

/** 紐づく作業項目がすべて解決（passing / dropped）しているか。stepName 省略で全項目。 */
function workReasons(state, stepName) {
  return (state.work_steps || [])
    .filter((w) => (stepName ? w.step === stepName : true) && w.status !== 'passing' && w.status !== 'dropped')
    .map((w) => R('work-unresolved', `作業項目 #${w.id} が未解決です（${w.status}）: ${w.title}${w.step ? `（step=${w.step}）` : ''}`));
}

/** verify の合格証拠と checker の判定（complete の前提）。status は問わない。 */
function completionReasons(env, state, stepDef) {
  const reasons = [];
  const st = stateOf(state, stepDef.name);
  const started = (st && st.started_at) || '';
  if (stepDef.verify && stepDef.verify.length) {
    const ev = st && st.evidence;
    if (!ev) reasons.push(R('evidence-missing', `検証が未実行です（step=${stepDef.name}。verify の ${stepDef.verify.map((c) => c.name).join(', ')}）`));
    else if (!ev.passed) reasons.push(R('evidence-missing', `検証が不合格です（step=${stepDef.name}。最新の証拠: ${ev.results.filter((r) => !r.ok).map((r) => r.name).join(', ')}）`));
    else if (ev.at < started) reasons.push(R('evidence-missing', `検証の証拠が古いです（着手前に実行されたもの。step=${stepDef.name}）`));
    else {
      const have = new Set(ev.results.filter((r) => r.ok).map((r) => r.name));
      const miss = stepDef.verify.filter((c) => !have.has(c.name)).map((c) => c.name);
      if (miss.length) reasons.push(R('evidence-missing', `検証項目が証拠に含まれていません: ${miss.join(', ')}（YAML の verify が変わった可能性。再実行してください）`));
    }
  }
  if (stepDef.checker) {
    const rv = st && st.review;
    if (!rv) reasons.push(R('review-missing', `checker（${stepDef.checker}）の判定がありません（step=${stepDef.name}）`));
    else if (rv.verdict !== 'pass') reasons.push(R('review-missing', `checker の判定が fail です（step=${stepDef.name}: ${rv.note || '理由の記載なし'}）。修正して再度 verify と review を行ってください`));
    else if (rv.by !== stepDef.checker) reasons.push(R('review-missing', `判定者が checker（${stepDef.checker}）ではありません（by=${rv.by}）`));
    else if (rv.at < started) reasons.push(R('review-missing', `checker の判定が古いです（着手前のもの。step=${stepDef.name}）`));
    else if (stepDef.verify && st.evidence && rv.at < st.evidence.at) reasons.push(R('review-missing', `checker の判定が最新の検証証拠より前のものです（検証後に再レビューしてください。step=${stepDef.name}）`));
  }
  reasons.push(...workReasons(state, stepDef.name));
  return reasons;
}

/** ステップが完了済みで、成果物・検証証拠・判定が揃っているか。 */
function stepDoneReasons(env, state, stepDef) {
  const st = stateOf(state, stepDef.name);
  if (!st || st.status !== 'completed') return [R('step-incomplete', `前ステップが未完了です: ${stepDef.name}（status=${st ? st.status : '不明'}）`)];
  return [...outputReasons(env, state, stepDef), ...completionReasons(env, state, stepDef)];
}

const phaseVisited = (state, phaseDef) => state.steps.some((s) => s.phase === phaseDef.name && s.status !== 'pending');

function phaseDoneReasons(env, state, phaseDef) {
  return phaseDef.steps.flatMap((s) => stepDoneReasons(env, state, s));
}

/** 知識読込の網羅性と段順。 */
function knowledgeReasons(env, state, phaseName, stepName) {
  const reasons = [];
  const expected = ctxlib.listKnowledge(env.def, env.dir, { phase: phaseName, step: stepName });
  const rc = state.reads_confirmed;
  let prevGroupMax = -1;
  let curGroup = null;
  let curMax = -1;
  for (const e of expected) {
    const group = `${SCOPE_RANK[e.scope]}:${e.stage}`;
    if (group !== curGroup) {
      prevGroupMax = Math.max(prevGroupMax, curMax);
      curGroup = group;
      curMax = -1;
    }
    const idx = rc.findIndex((r) => ctxlib.sameEntry(e, r));
    if (idx < 0) {
      reasons.push(R('knowledge-unread', `知識が未読です: [${e.scope}] stage${e.stage} ${e.key}`));
      continue;
    }
    if (idx < prevGroupMax) reasons.push(R('knowledge-order', `知識の段順違反です: [${e.scope}] stage${e.stage} ${e.key} が先行段より前に確認されています`));
    curMax = Math.max(curMax, idx);
  }
  return reasons;
}

function completeReasons(env, state) {
  const { def } = env;
  const reasons = [];
  const cur = def.phases.findIndex((p) => p.name === state.current.phase);
  if (cur < 0) return [R('other', `現在フェーズが定義にありません: ${state.current.phase}`)];
  if (!nextTargets(def, cur, state).includes('COMPLETE')) {
    reasons.push(R('transition', `現在のフェーズ ${state.current.phase} からは COMPLETE へ遷移できません（有効な遷移先: ${nextTargets(def, cur, state).join(', ')}）`));
  }
  const visited = def.phases.filter((p) => phaseVisited(state, p));
  if (!visited.some((p) => p.name === def.initial_phase)) reasons.push(R('transition', '初期フェーズが一度も実行されていません'));
  for (const p of visited) reasons.push(...phaseDoneReasons(env, state, p));
  reasons.push(...workReasons(state));
  return reasons;
}

function stepReasons(env, orig, to, opts = {}) {
  const { def } = env;
  const reasons = [];
  const ent = ctxlib.findStep(def, to);
  if (!ent) return [R('other', `未定義のステップです: ${to}`)];

  // 完了済みステップへの再着手（手戻り）は、リセット後の状態で検証する（知識も再読が必要）。
  // opts.noRework: 「完了済みの現在ステップ＝ステップ間」を手戻りとみなさない（フックが使う）。
  const st = stateOf(orig, to);
  const work = st && st.status === 'completed' && !opts.noRework ? resetFrom(def, orig, to).state : orig;

  // (a) 同一フェーズ内で先行するステップが完了し、成果物・検証証拠が揃っている
  for (let k = 0; k < ent.si; k++) reasons.push(...stepDoneReasons(env, work, ent.phase.steps[k]));

  // (b) フェーズ先頭なら、遷移元フェーズからの有効な遷移であること
  if (ent.si === 0 && ent.phase.name !== def.initial_phase) {
    const preds = def.phases
      .map((q, qi) => ({ q, qi }))
      .filter(({ qi }) => nextTargets(def, qi, orig).includes(ent.phase.name));
    if (!preds.length) {
      reasons.push(R('transition', `フェーズ ${ent.phase.name} へ遷移できるフェーズがありません（rules の next / mode_results を確認）`));
    } else {
      const results = preds.map(({ q, qi }) => ({ q, r: qi < ent.pi ? phaseDoneReasons(env, orig, q) : phaseVisited(orig, q) ? [] : [R('transition', `フェーズ ${q.name} に未着手です`)] }));
      if (!results.some((x) => x.r.length === 0)) reasons.push(...results[0].r.map((m) => R(m.cat, `[遷移元 ${results[0].q.name}] ${m.msg}`)));
    }
  }

  // (c) ステップ固有の追加ゲート
  const gate = ent.step.gate || {};
  for (const rs of gate.requires_steps || []) {
    const dep = ctxlib.findStep(def, rs);
    if (dep) reasons.push(...stepDoneReasons(env, work, dep.step));
  }
  for (const rf of gate.requires_files || []) {
    const rel = cfg.expandFeature(rf, env.feature);
    if (!fs.existsSync(path.join(env.specRoot, rel))) reasons.push(R('gate-file', `必須ファイルが実在しません: ${rel}`));
  }

  // (d) 知識読込（common + 当該フェーズ + 当該ステップ）が網羅・段順どおり
  reasons.push(...knowledgeReasons(env, work, ent.phase.name, to));
  return reasons;
}

/**
 * @param env  { def, dir, specRoot, feature }
 * @param opts { noRework: 完了済みステップへの検証を手戻りとして扱わない }
 * @returns { ok, reasons: string[], items: {cat,msg}[], hints: string[] }
 */
function checkGate(env, state, to, opts = {}) {
  const items = [];
  if (state.workflow !== env.def.name) items.push(R('other', `状態ファイルの workflow (${state.workflow}) が YAML の name (${env.def.name}) と一致しません`));
  if (state.terminal) items.push(R('other', `このワークフローは既に終端 (${state.terminal}) に到達しています`));
  if (!items.length) {
    if (to === 'ABORT') {
      /* 進行不能時の escape hatch。名前一致のみ検証 */
    } else if (to === 'COMPLETE') items.push(...completeReasons(env, state));
    else items.push(...stepReasons(env, state, to, opts));
  }
  // ヒント中の <p> / <s> は、対象ステップが分かる場合は実際の名前に置き換える（コピーしてそのまま実行できるように）
  const ent = to !== 'COMPLETE' && to !== 'ABORT' ? ctxlib.findStep(env.def, to) : null;
  const hints = hintsFor(items, state).map((h) => (ent ? h.split('<p>').join(ent.phase.name).split('<s>').join(to) : h));
  return { ok: items.length === 0, reasons: items.map((i) => i.msg), items, hints };
}

/** ブロックを追記ログに残す（状態ファイルは変更しない）。どのゲートが効いているかの計測・ハーネス見直し用。 */
function logBlock(env, source, to, items) {
  try {
    const file = path.join(env.specRoot, env.feature, BLOCK_LOG);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ at: cfg.now(), source, to, cats: [...new Set(items.map((i) => i.cat))], n: items.length })}\n`, 'utf8');
  } catch (_) {
    /* ログ失敗で本処理を止めない */
  }
}

/** 人間・エージェント向けの表示（理由 → 対処）。 */
function formatBlock(env, to, res, title = 'GATE BLOCKED') {
  const lines = [`${title}: ${env.state.workflow}/${env.feature} → ${to}`, ...res.reasons.map((r) => `  - ${r}`)];
  for (const h of res.hints) lines.push(`  → 対処: ${h}`);
  return lines.join('\n');
}

function main() {
  const args = cfg.parseArgs(process.argv.slice(2));
  const to = cfg.need(args, 'to');
  const env = cfg.resolveStateContext(args, process.cwd());
  const res = checkGate(env, env.state, to);
  if (res.ok) {
    console.log(`GATE OK: ${env.state.workflow}/${env.feature} → ${to}`);
    return 0;
  }
  console.error(formatBlock(env, to, res));
  return 2;
}

module.exports = { BLOCK_LOG, R, hintsFor, nextTargets, resetFrom, stepReasons, completeReasons, completionReasons, workReasons, outputReasons, knowledgeReasons, checkGate, phaseVisited, logBlock, formatBlock };

if (require.main === module) cfg.runCli(main);
