#!/usr/bin/env node
'use strict';
/**
 * 状態ファイル (<spec_root>/<feature>/.workflow-state.json) の生成・更新。
 * 生 JSON を手書きせず、必ずこのスクリプト経由で更新する。書き込み前にスキーマ自己検証する。
 *
 *   init          --workflow <名> --feature <f> [--force]       実行開始（--workflow は init でのみ必須）
 *   show          --feature <f> [--json]
 *   confirm-read  --feature <f> --key <相対パス> --scope <common|phase|phase/step> --stage <n> --heading "<先頭見出し>" [--phase <p>] [--step <s>]
 *   refresh-mode  --feature <f> [--set-flag <name> [--value true|false]]
 *   start         --feature <f> --step <s> [--agent <論理名>]   ゲート検証後に着手（未充足は exit 2）
 *   complete      --feature <f> --step <s>                       成果物の実在を確認して完了
 *   approve       --feature <f> --step <s> [--output <path>]     ユーザー承認済みの成果物を記録
 *   loop-incr     --feature <f> --counter <name> [--max <n>] [--step <s>]   上限到達で exit 3 / 未定義カウンタ名は exit 1
 *   loop-show     --feature <f> [--counter <name>]
 *   finish        --feature <f>                                  COMPLETE 終端検証 → 終端へ
 *   abort         --feature <f> --reason "<理由>"                ABORT（進行不能時の escape hatch）
 *   plan          --feature <f> --text "<作業計画>"
 *   verify        --feature <f> --step <s>                       YAML の verify（検証コマンド）をハーネスが実行し、証拠を記録（不合格は exit 2）
 *   review        --feature <f> --step <s> --verdict <pass|fail> --by <checker> [--note "<所見>"]   checker の独立レビュー結果を記録
 *   clean-check   --feature <f>                                  clean_state（ビルド・テスト・取り残し・起動経路）を実行して記録
 *   work-add      --feature <f> --title "<振る舞い>" --verify "<検証コマンド>" [--step <s>]   作業項目（機能リスト）を追加
 *   work-start    --feature <f> --id <n>                         active にする（同時に 1 件 = WIP=1。違反は exit 2）
 *   work-verify   --feature <f> --id <n>                         検証コマンドを実行。合格のときだけ passing になる（不合格は exit 2）
 *   work-block    --feature <f> --id <n> --reason "<理由>"
 *   work-drop     --feature <f> --id <n> --reason "<理由>"       やらないと決めた項目（理由必須）
 *   work-commit   --feature <f> --id <n> --commit <sha>          passing の項目にコミットを紐づける
 *   decide        --feature <f> --title "<決定>" --reason "<理由>" [--rejected "<却下した案>"]   決定ログ（decisions.md）に追記
 *   handoff       --feature <f> [--note "<メモ>"]                セッション引き継ぎ（handoff.md）を状態から生成
 *   resume        --feature <f>                                  新しいセッションの再開用に現在地・引き継ぎ・次の一手を表示
 *   metrics       --feature <f> [--json]                         ブロック回数・VCR・ステップ所要などの計測
 *
 * exit code: 0 OK / 1 使用法・未定義名・内部エラー（状態は変更しない）/ 2 ゲートブロック・見出し不一致・検証不合格・WIP 違反 / 3 ループ上限到達
 */
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/devworkflow-config.cjs');
const runner = require('./lib/devworkflow-runner.cjs');
const ctxlib = require('./workflow-context.cjs');
const gate = require('./workflow-gate-check.cjs');

const BOOLS = ['json', 'force'];
const clone = (o) => JSON.parse(JSON.stringify(o));
const featureDir = (env) => path.join(env.specRoot, env.feature);
const stamp = () => Date.now().toString(36);
const stepSt = (state, name) => state.steps.find((s) => s.name === name);

function save(env, state, action, detail) {
  state.updated_at = cfg.now();
  state.history.push({ at: state.updated_at, action, ...(detail ? { detail } : {}) });
  const errs = cfg.validateSchema('workflow-state.schema.json', state);
  if (errs.length) throw new cfg.CliError(1, `状態のスキーマ自己検証に失敗したため書き込みませんでした（状態は変更されていません）:\n  ${errs.join('\n  ')}`);
  const tmp = `${env.statePath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, env.statePath);
}

function evaluateModes(env, state) {
  for (const p of env.def.phases) {
    const md = p.mode_decision;
    if (!md) continue;
    let value = md.default;
    for (const r of md.rules) {
      const hit = r.when_exists !== undefined ? fs.existsSync(path.join(env.specRoot, cfg.expandFeature(r.when_exists, env.feature))) : state.flags[r.when_flag] === true;
      if (hit) {
        value = r.value;
        break;
      }
    }
    state.mode_results[md.variable] = value;
  }
}

const stepEntry = (env, name) => {
  const ent = ctxlib.findStep(env.def, name);
  if (!ent) throw new cfg.CliError(1, `未定義のステップ: ${name}`);
  return ent;
};

/** ゲート未充足（exit 2）。理由と対処を表示し、ブロックを追記ログに残す（状態ファイルは変更しない）。 */
function blocked(env, to, res) {
  gate.logBlock(env, 'state', to, res.items);
  throw new cfg.CliError(2, gate.formatBlock(env, to, res));
}

/** {cat,msg} の配列から blocked() 用の結果を作る。 */
function resOf(env, items, stepName) {
  const ent = stepName ? ctxlib.findStep(env.def, stepName) : null;
  const hints = gate.hintsFor(items, env.state).map((h) => (ent ? h.split('<p>').join(ent.phase.name).split('<s>').join(stepName) : h));
  return { ok: false, items, reasons: items.map((i) => i.msg), hints };
}

function cmdInit(args) {
  const name = cfg.need(args, 'workflow');
  const feature = cfg.need(args, 'feature');
  cfg.validateFeatureName(feature);
  if (name.startsWith('_')) throw new cfg.CliError(1, `'${name}' は雛形です（編集・実行禁止）。workflows/<新名>/ にコピーしてから使ってください。`);
  const wf = cfg.loadWorkflow(name, process.cwd());
  const { errors } = require('./validate-workflow.cjs').validateWorkflowDef(wf, {});
  if (errors.length) throw new cfg.CliError(1, `ワークフロー定義の静的検証に失敗しました:\n  ${errors.join('\n  ')}`);
  const existing = cfg.locateState(wf.ctx, feature);
  if (existing && !args.force) throw new cfg.CliError(1, `feature '${feature}' の状態ファイルは既にあります（${existing.statePath}）。作り直すなら --force`);
  const statePath = existing ? existing.statePath : path.join(wf.specRoot, feature, cfg.STATE_FILE);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const t = cfg.now();
  const env = { ...wf, feature, statePath };
  const state = {
    workflow: name,
    feature,
    created_at: t,
    updated_at: t,
    seq: 0,
    terminal: null,
    terminal_reason: null,
    clean_state: null,
    mode_results: {},
    flags: {},
    current: { phase: wf.def.initial_phase, step: null },
    steps: wf.def.phases.flatMap((p) => p.steps.map((s) => ({ phase: p.name, name: s.name, status: 'pending', gate_checks_passed: false, outputs_approved: {}, agent: null, evidence: null, review: null, started_seq: null, started_at: null, completed_at: null }))),
    reads_confirmed: [],
    loop_counters: {},
    history: [],
  };
  evaluateModes(env, state);
  save(env, state, 'init', `workflow=${name}`);
  console.log(`初期化しました: ${statePath}`);
  console.log(`次: node scripts/workflow-context.cjs --workflow ${name} --phase ${wf.def.initial_phase} --list-knowledge --feature ${feature}`);
  return 0;
}

function cmdShow(env, args) {
  const s = env.state;
  if (args.json) {
    console.log(JSON.stringify(s, null, 2));
    return 0;
  }
  console.log(`workflow=${s.workflow} feature=${s.feature} terminal=${s.terminal || '-'}${s.terminal_reason ? ` (${s.terminal_reason})` : ''}`);
  console.log(`current: phase=${s.current.phase} step=${s.current.step || '-'}`);
  console.log(`mode_results: ${JSON.stringify(s.mode_results)}  flags: ${JSON.stringify(s.flags)}`);
  console.log(`loop_counters: ${JSON.stringify(s.loop_counters)}  reads_confirmed: ${s.reads_confirmed.length}件`);
  for (const st of s.steps) {
    const ent = ctxlib.findStep(env.def, st.name);
    const outs = (ent.step.outputs || []).map((o) => `${cfg.expandFeature(o.path, env.feature)}${st.outputs_approved[o.path] ? '✔' : ''}`).join(', ');
    const marks = [ent.step.verify ? `verify:${st.evidence ? (st.evidence.passed ? 'pass' : 'FAIL') : '未実行'}` : '', ent.step.checker ? `review:${st.review ? st.review.verdict : '未実施'}` : ''].filter(Boolean).join(' ');
    console.log(`  [${st.status.padEnd(11)}] ${st.phase}/${st.name}${marks ? `  ${marks}` : ''}${outs ? `  outputs: ${outs}` : ''}`);
  }
  const ws = s.work_steps || [];
  if (ws.length) {
    console.log(`作業項目（VCR=${vcr(ws)}）:`);
    for (const w of ws) console.log(`  #${w.id} [${w.status}] ${w.title}${w.step ? `  (step=${w.step})` : ''}${w.commit ? `  commit=${w.commit}` : ''}`);
  }
  return 0;
}

/** VCR（Verified Completion Rate）= 検証済み(passing) / 着手済み(active+blocked+passing)。 */
function vcr(ws) {
  const started = ws.filter((w) => ['active', 'blocked', 'passing'].includes(w.status)).length;
  const passing = ws.filter((w) => w.status === 'passing').length;
  return started ? `${passing}/${started}` : '-';
}

function cmdConfirmRead(env, args) {
  const key = cfg.need(args, 'key');
  const scope = cfg.need(args, 'scope');
  if (!ctxlib.SCOPES.includes(scope)) throw new cfg.CliError(1, `--scope は ${ctxlib.SCOPES.join('|')} のいずれか`);
  const stage = Number(cfg.need(args, 'stage'));
  if (!Number.isInteger(stage) || stage < 1) throw new cfg.CliError(1, '--stage は 1 以上の整数');
  const heading = cfg.need(args, 'heading');
  let phase;
  let step;
  if (scope !== 'common') phase = args.phase || env.state.current.phase;
  if (scope === 'phase/step') {
    step = cfg.need(args, 'step');
    phase = stepEntry(env, step).phase.name;
  }
  const expected = ctxlib.listKnowledge(env.def, env.dir, { phase, step });
  const match = expected.find((e) => e.key === key && e.scope === scope && e.stage === stage);
  if (!match) {
    throw new cfg.CliError(2, `この組合せは list-knowledge に存在しません (key=${key} scope=${scope} stage=${stage}${phase ? ` phase=${phase}` : ''}${step ? ` step=${step}` : ''})。list-knowledge の出力どおりに申告してください（scope が phase / phase/step なら、行に表示された --phase / --step も渡す。--phase の既定は現在フェーズ ${env.state.current.phase}）。`);
  }
  const actual = ctxlib.readHeading(path.join(env.dir, key));
  if (actual.trimEnd() !== heading.trimEnd()) {
    gate.logBlock(env, 'state', `confirm-read:${key}`, [gate.R('heading-mismatch', '')]);
    throw new cfg.CliError(2, `見出しが実ファイルの先頭見出しと一致しません: ${key}\n  ファイルを read し、先頭見出し（最初の # 行。無ければ先頭非空 80 文字）を # マーカー込みで厳密に申告してください。`);
  }
  // 再確認（セッション再開時の読み直しや段順の是正）は、古い記録を消して末尾に記録し直す。
  // 順番どおり（common → phase → step、段順）に読み直せば、段順違反も解消できる。
  const state = clone(env.state);
  const before = state.reads_confirmed.length;
  state.reads_confirmed = state.reads_confirmed.filter((r) => !ctxlib.sameEntry(match, r));
  const again = state.reads_confirmed.length !== before;
  state.reads_confirmed.push({ key, scope, stage, heading: actual.trimEnd(), ...(match.phase ? { phase: match.phase } : {}), ...(match.step ? { step: match.step } : {}), confirmed_at: cfg.now() });
  save(env, state, again ? 're-confirm-read' : 'confirm-read', `${scope}:${stage}:${key}`);
  console.log(`${again ? '再確認を記録し直しました' : '確認を記録しました'}: [${scope}] stage${stage} ${key}`);
  return 0;
}

function cmdRefreshMode(env, args) {
  const state = clone(env.state);
  if (args['set-flag'] !== undefined) {
    const name = args['set-flag'];
    const allowed = new Set(env.def.phases.flatMap((p) => (p.mode_decision ? p.mode_decision.rules.map((r) => r.when_flag).filter(Boolean) : [])));
    if (!allowed.has(name)) throw new cfg.CliError(1, `フラグ '${name}' は YAML の mode_decision.rules[].when_flag に定義されていません（定義済み: ${[...allowed].join(', ') || 'なし'}）。状態は変更していません。`);
    const v = args.value === undefined ? 'true' : args.value;
    if (v !== 'true' && v !== 'false') throw new cfg.CliError(1, '--value は true|false');
    state.flags[name] = v === 'true';
  }
  evaluateModes(env, state);
  save(env, state, 'refresh-mode', args['set-flag'] ? `set-flag ${args['set-flag']}` : undefined);
  console.log(`mode_results: ${JSON.stringify(state.mode_results)}  flags: ${JSON.stringify(state.flags)}`);
  return 0;
}

function cmdStart(env, args) {
  const stepName = cfg.need(args, 'step');
  const ent = stepEntry(env, stepName);
  const res = gate.checkGate(env, env.state, stepName);
  if (!res.ok) blocked(env, stepName, res);
  let state = clone(env.state);
  let st = state.steps.find((s) => s.name === stepName);
  const notes = [];
  if (st.status === 'completed') {
    const r = gate.resetFrom(env.def, state, stepName);
    state = r.state;
    st = state.steps.find((s) => s.name === stepName);
    notes.push(`手戻り: ${r.resetSteps.join(', ')} を未着手へ戻しました`);
  }
  if (st.status !== 'in_progress') {
    state.seq += 1;
    st.status = 'in_progress';
    st.started_seq = state.seq;
    st.started_at = cfg.now();
    st.completed_at = null;
  }
  st.gate_checks_passed = true;
  if (args.agent) {
    if (!env.def.agents || !env.def.agents[args.agent]) throw new cfg.CliError(1, `--agent '${args.agent}' は YAML の agents に定義されていません`);
    st.agent = args.agent;
  } else if (ent.step.delegate) {
    st.agent = ent.step.delegate;
  }
  state.current = { phase: ent.phase.name, step: stepName };
  save(env, state, 'start', [stepName, ...notes].join(' / '));
  notes.forEach((n) => console.log(n));
  console.log(`着手: ${ent.phase.name}/${stepName}（owner=${ent.step.owner}${st.agent ? ` agent=${st.agent}` : ''}）`);
  return 0;
}

function cmdComplete(env, args) {
  const stepName = cfg.need(args, 'step');
  const ent = stepEntry(env, stepName);
  const state = clone(env.state);
  const st = state.steps.find((s) => s.name === stepName);
  if (st.status !== 'in_progress') throw new cfg.CliError(2, `step '${stepName}' は ${st.status} です。start してから complete してください。`);
  const missing = (ent.step.outputs || []).map((o) => cfg.expandFeature(o.path, env.feature)).filter((rel) => !fs.existsSync(path.join(env.specRoot, rel)));
  if (missing.length) {
    gate.logBlock(env, 'state', `complete:${stepName}`, [gate.R('output-missing', '')]);
    throw new cfg.CliError(2, `成果物が実在しないため完了できません:\n  - ${missing.join('\n  - ')}\n  → 対処: ${'成果物を YAML の outputs[].path に作成してから complete する'}`);
  }
  // 完了の根拠は AI の自己申告ではなく、ハーネスが実行した検証の証拠・checker の判定・作業項目の解決
  const items = gate.completionReasons(env, state, ent.step);
  if (items.length) blocked(env, `complete:${stepName}`, resOf(env, items, stepName));
  st.status = 'completed';
  st.completed_at = cfg.now();
  save(env, state, 'complete', stepName);
  const needApproval = (ent.step.outputs || []).filter((o) => o.approval === 'required');
  console.log(`完了: ${stepName}`);
  if (needApproval.length) console.log(`承認が必要な成果物: ${needApproval.map((o) => cfg.expandFeature(o.path, env.feature)).join(', ')}（ユーザー承認後に approve）`);
  return 0;
}

// ---- 検証・独立レビュー ------------------------------------------------------------

function cmdVerify(env, args) {
  const stepName = cfg.need(args, 'step');
  const ent = stepEntry(env, stepName);
  const state = clone(env.state);
  const st = stepSt(state, stepName);
  if (st.status !== 'in_progress') throw new cfg.CliError(2, `step '${stepName}' は ${st.status} です。start してから verify してください。`);
  if (!ent.step.verify) throw new cfg.CliError(1, `step '${stepName}' に verify（検証コマンド）が定義されていません。`);
  const r = runner.runChecks(ent.step.verify, { cwd: env.ctx.projectRoot, featureDir: featureDir(env), logPrefix: `${stepName}-${stamp()}`, now: cfg.now });
  st.evidence = { at: cfg.now(), passed: r.passed, results: r.results };
  save(env, state, 'verify', `${stepName}: ${r.passed ? 'pass' : 'fail'}`);
  for (const x of r.results) console.log(`  [${x.level}] ${x.name}: ${x.ok ? 'OK' : x.skipped ? 'SKIP' : 'NG'}${x.ms !== undefined ? ` (${x.ms}ms)` : ''}`);
  if (r.passed) {
    console.log(`VERIFY OK: ${stepName}（証拠を記録しました。次: ${ent.step.checker ? `checker(${ent.step.checker}) に独立レビューさせて review → ` : ''}complete）`);
    return 0;
  }
  console.error(`VERIFY NG: ${stepName}\n${runner.formatFailures(r.results)}\n  → 対処: 上の出力・ログを読んで原因を直し、もう一度 verify を実行する（合格するまで complete できません）`);
  return 2;
}

function cmdReview(env, args) {
  const stepName = cfg.need(args, 'step');
  const verdict = cfg.need(args, 'verdict');
  const by = cfg.need(args, 'by');
  if (!['pass', 'fail'].includes(verdict)) throw new cfg.CliError(1, '--verdict は pass|fail');
  const ent = stepEntry(env, stepName);
  if (!ent.step.checker) throw new cfg.CliError(1, `step '${stepName}' に checker が定義されていません。`);
  if (by !== ent.step.checker) throw new cfg.CliError(1, `判定者は YAML の checker（${ent.step.checker}）である必要があります（--by ${by}）。作った人とは別の checker に確かめさせてください。`);
  const state = clone(env.state);
  const st = stepSt(state, stepName);
  if (st.status !== 'in_progress') throw new cfg.CliError(2, `step '${stepName}' は ${st.status} です。start してから review してください。`);
  if (ent.step.verify && !(st.evidence && st.evidence.passed)) throw new cfg.CliError(2, `検証が未合格です。先に verify を合格させてから checker にレビューさせてください（証拠なしのレビューは根拠になりません）。`);
  st.review = { verdict, by, at: cfg.now(), ...(args.note ? { note: args.note } : {}) };
  save(env, state, 'review', `${stepName}: ${verdict} by ${by}`);
  console.log(`レビューを記録: ${stepName} → ${verdict}（by ${by}）`);
  if (verdict === 'fail') {
    console.log(`  → 対処: 指摘を修正 → verify → 再レビュー。${ent.step.loop_limit ? `反復は loop-incr --counter ${ent.step.loop_limit.counter} で数える（exit 3 で残件を残して打ち切る）。` : ''}`);
  }
  return 0;
}

// ---- clean state ------------------------------------------------------------------

/** cross_cutting.clean_state（コマンド検証＋禁止パターン走査）を実行する。未定義なら null。 */
function runCleanState(env) {
  const cs = env.def.cross_cutting && env.def.cross_cutting.clean_state;
  if (!cs) return null;
  const results = [];
  if (cs.checks && cs.checks.length) {
    results.push(...runner.runChecks(cs.checks, { cwd: env.ctx.projectRoot, featureDir: featureDir(env), logPrefix: `clean-${stamp()}`, now: cfg.now }).results);
  }
  if (cs.forbid && cs.forbid.length) {
    const found = runner.scanForbidden(cs.forbid, env.ctx.projectRoot);
    for (const rule of cs.forbid) {
      const hits = found.filter((f) => f.rule === rule.name);
      results.push({
        name: rule.name,
        level: 'static',
        exit: hits.length,
        ok: hits.length === 0,
        at: cfg.now(),
        ...(hits.length ? { tail: hits.slice(0, 12).map((h) => `${h.file}:${h.line}: ${h.text}`).join('\n') + (hits.length > 12 ? `\n…他 ${hits.length - 12} 件` : ''), ...(rule.fix ? { fix: rule.fix } : {}) } : {}),
      });
    }
  }
  return { at: cfg.now(), passed: results.every((x) => x.ok), results };
}

function cmdCleanCheck(env) {
  const cs = runCleanState(env);
  if (!cs) {
    console.log('clean_state が YAML（cross_cutting.clean_state）に定義されていません。ビルド・テスト・取り残し・起動経路の検証を定義することを推奨します。');
    return 0;
  }
  const state = clone(env.state);
  state.clean_state = cs;
  save(env, state, 'clean-check', cs.passed ? 'pass' : 'fail');
  for (const x of cs.results) console.log(`  [${x.level}] ${x.name}: ${x.ok ? 'OK' : x.skipped ? 'SKIP' : 'NG'}`);
  if (cs.passed) {
    console.log('CLEAN STATE OK');
    return 0;
  }
  console.error(`CLEAN STATE NG\n${runner.formatFailures(cs.results)}\n  → 対処: 直してから clean-check を再実行する`);
  return 2;
}

function cmdApprove(env, args) {
  const stepName = cfg.need(args, 'step');
  const ent = stepEntry(env, stepName);
  const state = clone(env.state);
  const st = state.steps.find((s) => s.name === stepName);
  if (st.status !== 'completed') throw new cfg.CliError(2, `step '${stepName}' は ${st.status} です。complete 後に approve してください。`);
  const outputs = ent.step.outputs || [];
  let targets = outputs.filter((o) => o.approval === 'required');
  if (args.output) {
    targets = outputs.filter((o) => o.path === args.output);
    if (!targets.length) throw new cfg.CliError(1, `--output '${args.output}' は step '${stepName}' の outputs にありません（YAML の path を指定）`);
  }
  if (!targets.length) {
    console.log('承認が必要な成果物はありません。');
    return 0;
  }
  for (const o of targets) {
    const rel = cfg.expandFeature(o.path, env.feature);
    if (!fs.existsSync(path.join(env.specRoot, rel))) throw new cfg.CliError(2, `成果物が実在しないため承認できません: ${rel}`);
    st.outputs_approved[o.path] = true;
  }
  save(env, state, 'approve', `${stepName}: ${targets.map((o) => o.path).join(', ')}`);
  console.log(`承認を記録: ${targets.map((o) => cfg.expandFeature(o.path, env.feature)).join(', ')}`);
  return 0;
}

function loopOwner(env, counter) {
  const owners = ctxlib.flatSteps(env.def).filter((x) => x.step.loop_limit && x.step.loop_limit.counter === counter);
  if (!owners.length) {
    const defined = ctxlib.flatSteps(env.def).filter((x) => x.step.loop_limit).map((x) => x.step.loop_limit.counter);
    throw new cfg.CliError(1, `カウンタ '${counter}' は YAML の loop_limit.counter に定義されていません（定義済み: ${defined.join(', ') || 'なし'}）。状態は変更していません。`);
  }
  return owners[0];
}

/** 上限の優先順: --max > yaml default_max > 既定 5 */
function loopMax(owner, args) {
  if (args.max !== undefined) {
    const n = Number(args.max);
    if (!Number.isInteger(n) || n < 1) throw new cfg.CliError(1, '--max は 1 以上の整数');
    return n;
  }
  return owner.step.loop_limit.default_max || cfg.DEFAULT_LOOP_MAX;
}

function cmdLoopIncr(env, args) {
  const counter = cfg.need(args, 'counter');
  const owner = loopOwner(env, counter);
  if (args.step && args.step !== owner.step.name) throw new cfg.CliError(1, `カウンタ '${counter}' は step '${owner.step.name}' のものです（--step ${args.step} と不一致）`);
  const max = loopMax(owner, args);
  const state = clone(env.state);
  const count = (state.loop_counters[counter] || 0) + 1;
  state.loop_counters[counter] = count;
  save(env, state, 'loop-incr', `${counter}=${count}/${max}`);
  console.log(`counter=${counter} count=${count} max=${max}${count >= max ? '  → 上限到達（残件を残して打ち切る）' : ''}`);
  return count >= max ? 3 : 0;
}

function cmdLoopShow(env, args) {
  const owners = ctxlib.flatSteps(env.def).filter((x) => x.step.loop_limit && (!args.counter || x.step.loop_limit.counter === args.counter));
  if (args.counter && !owners.length) loopOwner(env, args.counter);
  for (const o of owners) {
    const c = o.step.loop_limit.counter;
    console.log(`counter=${c} count=${env.state.loop_counters[c] || 0} max=${o.step.loop_limit.default_max || cfg.DEFAULT_LOOP_MAX} step=${o.step.name}`);
  }
  if (!owners.length) console.log('(loop_limit の定義はありません)');
  return 0;
}

function cmdFinish(env) {
  const res = gate.checkGate(env, env.state, 'COMPLETE');
  if (!res.ok) blocked(env, 'COMPLETE', res);
  const state = clone(env.state);
  // セッション（ワークフロー）の完了＝検証合格 かつ clean state。clean_state が定義されていれば必ず実行して合格を要求する。
  const cs = runCleanState(env);
  if (cs) {
    state.clean_state = cs;
    if (!cs.passed) {
      gate.logBlock(env, 'state', 'COMPLETE', [gate.R('clean-state', '')]);
      save(env, state, 'clean-check', 'fail (finish)');
      throw new cfg.CliError(2, `GATE BLOCKED: ${env.state.workflow}/${env.feature} → COMPLETE\n  - clean state が不合格です（ビルド・テスト・取り残し・起動経路のいずれかが未達）\n${runner.formatFailures(cs.results)}\n  → 対処: 直してから finish を再実行する`);
    }
  }
  state.terminal = 'COMPLETE';
  state.terminal_reason = null;
  save(env, state, 'finish', 'COMPLETE');
  console.log(`COMPLETE: 終端検証${cs ? 'と clean state 検証' : ''}を通過しました。${cs ? '' : '（clean_state 未定義: ビルド・テスト・取り残し・起動経路の検証を YAML に定義することを推奨）'}`);
  console.log('  → 引き継ぎを残すなら: workflow-state.cjs handoff --feature <f>');
  return 0;
}

function cmdAbort(env, args) {
  const reason = cfg.need(args, 'reason');
  const res = gate.checkGate(env, env.state, 'ABORT');
  if (!res.ok) blocked(env, 'ABORT', res);
  const state = clone(env.state);
  state.terminal = 'ABORT';
  state.terminal_reason = reason;
  save(env, state, 'abort', reason);
  console.log(`ABORT: ${reason}`);
  return 0;
}

function cmdPlan(env, args) {
  const state = clone(env.state);
  state.plan = cfg.need(args, 'text');
  save(env, state, 'plan');
  console.log('作業計画を記録しました。');
  return 0;
}

// ---- 作業項目（機能リスト）---------------------------------------------------------
// 振る舞い(title) + 検証コマンド(verify) + 状態(status) の三つ組。状態遷移はハーネスが握る:
//   not_started → active（work-start。同時に 1 件 = WIP=1）→ passing（work-verify が検証に成功したときだけ）
//   active → blocked（work-block）/ dropped（work-drop。理由必須）。passing に直接はできない。

function workCtx(env, args) {
  const id = Number(cfg.need(args, 'id'));
  const state = clone(env.state);
  const w = (state.work_steps || []).find((x) => x.id === id);
  if (!w) throw new cfg.CliError(1, `作業項目 #${args.id} がありません（show で一覧）`);
  return { state, w, id };
}

function cmdWorkAdd(env, args) {
  const title = cfg.need(args, 'title');
  if (args.verify === undefined || args.verify === true || !String(args.verify).trim()) {
    throw new cfg.CliError(1, 'work-add には --verify（完了を判定する検証コマンド）が必須です。振る舞い + 検証 + 状態の三つ組にしてください（検証できない項目は完了を主張できません）。');
  }
  if (runner.hasPlaceholder(args.verify)) throw new cfg.CliError(1, `--verify に未置換のプレースホルダー <...> があります: ${args.verify}`);
  if (args.step) stepEntry(env, args.step);
  const state = clone(env.state);
  state.work_steps = state.work_steps || [];
  const id = state.work_steps.reduce((m, w) => Math.max(m, w.id), 0) + 1;
  state.work_steps.push({ id, title, verify: args.verify, status: 'not_started', ...(args.step ? { step: args.step } : {}), updated_at: cfg.now() });
  save(env, state, 'work-add', `#${id} ${title}`);
  console.log(`作業項目 #${id} を追加しました（not_started）。`);
  return 0;
}

function cmdWorkStart(env, args) {
  const { state, w, id } = workCtx(env, args);
  if (w.status === 'active') {
    console.log(`#${id} は既に active です。`);
    return 0;
  }
  if (!['not_started', 'blocked'].includes(w.status)) throw new cfg.CliError(2, `#${id} は ${w.status} です（着手できるのは not_started / blocked）。`);
  const other = state.work_steps.find((x) => x.status === 'active');
  if (other) {
    gate.logBlock(env, 'state', `work-start:${id}`, [gate.R('wip', '')]);
    throw new cfg.CliError(2, `WIP=1 違反: #${other.id} が active です（${other.title}）。\n  → 対処: 先に #${other.id} を work-verify で passing にするか、work-block / work-drop で外してください（複数同時に進めると全部が中途半端になります）。`);
  }
  w.status = 'active';
  w.updated_at = cfg.now();
  save(env, state, 'work-start', `#${id}`);
  console.log(`#${id} を active にしました（WIP=1）。実装後に work-verify。`);
  return 0;
}

function cmdWorkVerify(env, args) {
  const { state, w, id } = workCtx(env, args);
  if (w.status !== 'active') throw new cfg.CliError(2, `#${id} は ${w.status} です。work-start してから work-verify してください。`);
  const r = runner.runChecks([{ name: `work-${id}`, level: 'behavior', run: w.verify }], { cwd: env.ctx.projectRoot, featureDir: featureDir(env), logPrefix: `work-${id}-${stamp()}`, now: cfg.now });
  w.evidence = { at: cfg.now(), passed: r.passed, results: r.results };
  w.updated_at = cfg.now();
  if (r.passed) w.status = 'passing';
  save(env, state, 'work-verify', `#${id}: ${r.passed ? 'passing' : 'fail'}`);
  if (r.passed) {
    console.log(`#${id} → passing（検証コマンドの合格を証拠として記録しました）`);
    return 0;
  }
  console.error(`#${id} は不合格のため active のままです。\n${runner.formatFailures(r.results)}\n  → 対処: 原因を直して work-verify を再実行する`);
  return 2;
}

function cmdWorkBlock(env, args) {
  const { state, w, id } = workCtx(env, args);
  const reason = cfg.need(args, 'reason');
  if (w.status !== 'active') throw new cfg.CliError(2, `#${id} は ${w.status} です（blocked にできるのは active のみ）。`);
  w.status = 'blocked';
  w.reason = reason;
  w.updated_at = cfg.now();
  save(env, state, 'work-block', `#${id}: ${reason}`);
  console.log(`#${id} → blocked`);
  return 0;
}

function cmdWorkDrop(env, args) {
  const { state, w, id } = workCtx(env, args);
  const reason = cfg.need(args, 'reason');
  if (w.status === 'passing') throw new cfg.CliError(2, `#${id} は既に passing です。`);
  w.status = 'dropped';
  w.reason = reason;
  w.updated_at = cfg.now();
  save(env, state, 'work-drop', `#${id}: ${reason}`);
  console.log(`#${id} → dropped（${reason}）`);
  return 0;
}

function cmdWorkCommit(env, args) {
  const { state, w, id } = workCtx(env, args);
  const commit = cfg.need(args, 'commit');
  if (w.status !== 'passing') throw new cfg.CliError(2, `#${id} は ${w.status} です（コミットを紐づけられるのは検証済みの passing のみ）。`);
  w.commit = commit;
  w.updated_at = cfg.now();
  save(env, state, 'work-commit', `#${id} ${commit}`);
  console.log(`#${id} に commit ${commit} を紐づけました。`);
  return 0;
}

// ---- 決定ログ・引き継ぎ・再開・計測 -------------------------------------------------

function cmdDecide(env, args) {
  const title = cfg.need(args, 'title');
  const reason = cfg.need(args, 'reason');
  const file = path.join(featureDir(env), 'decisions.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const head = fs.existsSync(file) ? '' : `# 決定ログ: ${env.state.workflow}/${env.feature}\n\n（なぜそうしたか。会話の圧縮で失われやすい「理由」を残す）\n`;
  const entry = `\n## ${cfg.now().slice(0, 10)} ${title}\n- 理由: ${reason}\n${args.rejected ? `- 却下した案: ${args.rejected}\n` : ''}- 時点: phase=${env.state.current.phase} step=${env.state.current.step || '-'}\n`;
  fs.appendFileSync(file, head + entry, 'utf8');
  const state = clone(env.state);
  save(env, state, 'decide', title);
  console.log(`決定を ${path.relative(env.ctx.projectRoot, file).split(path.sep).join('/')} に追記しました。`);
  return 0;
}

/** 次にやることを状態から機械的に導く。 */
function nextAction(env) {
  const s = env.state;
  const def = env.def;
  if (s.terminal) return `終端済み（${s.terminal}）。やることはありません。`;
  const phase = def.phases.find((p) => p.name === s.current.phase);
  if (!s.current.step) return `step ${phase.steps[0].name} を着手する（知識を読んでから gate-check → start）。`;
  const ent = ctxlib.findStep(def, s.current.step);
  const st = stepSt(s, s.current.step);
  if (st.status === 'in_progress') {
    const items = [...gate.outputReasons(env, s, ent.step).filter((i) => i.cat === 'output-missing'), ...gate.completionReasons(env, s, ent.step)];
    return `step ${s.current.step} を完了させる。残り: ${items.length ? items.map((i) => i.msg).join(' / ') : '成果物を作成して complete'}`;
  }
  const nextInPhase = ent.phase.steps[ent.si + 1];
  if (nextInPhase) return `step ${nextInPhase.name} を着手する（承認が必要な成果物は先に approve）。`;
  const targets = gate.nextTargets(def, ent.pi, s);
  if (targets.includes('COMPLETE')) return 'finish を実行する（終端検証と clean state）。';
  const nextPhase = def.phases.find((p) => p.name === targets.find((t) => def.phases.some((q) => q.name === t)));
  return nextPhase ? `フェーズ ${nextPhase.name} の先頭 step ${nextPhase.steps[0].name} を着手する（遷移先フェーズの知識だけ読む）。` : '遷移先を確認する（rules）。';
}

function nextStepName(env) {
  const s = env.state;
  if (s.terminal) return null;
  const phase = env.def.phases.find((p) => p.name === s.current.phase);
  if (!s.current.step) return { phase: phase.name, step: phase.steps[0].name };
  const ent = ctxlib.findStep(env.def, s.current.step);
  const st = stepSt(s, s.current.step);
  if (st.status === 'in_progress') return { phase: ent.phase.name, step: ent.step.name };
  const nxt = ent.phase.steps[ent.si + 1];
  if (nxt) return { phase: ent.phase.name, step: nxt.name };
  const targets = gate.nextTargets(env.def, ent.pi, s);
  const np = env.def.phases.find((p) => p.name === targets.find((t) => env.def.phases.some((q) => q.name === t)));
  return np ? { phase: np.name, step: np.steps[0].name } : null;
}

function cmdHandoff(env, args) {
  const s = env.state;
  const lines = [];
  const stepLine = (st) => {
    const ent = ctxlib.findStep(env.def, st.name);
    const outs = (ent.step.outputs || []).map((o) => `${cfg.expandFeature(o.path, env.feature)}${st.outputs_approved[o.path] ? '（承認済）' : ''}`);
    return `${st.phase}/${st.name}${outs.length ? ` — ${outs.join(', ')}` : ''}`;
  };
  lines.push(`# ハンドオフ: ${s.workflow}/${env.feature}`, '', `更新: ${cfg.now()}（状態ファイルから自動生成。手書きしない）`, '');
  lines.push('## 現在地', `- phase=${s.current.phase} step=${s.current.step || '-'}${s.terminal ? `  terminal=${s.terminal}` : ''}`, `- mode_results: ${JSON.stringify(s.mode_results)}`, '');
  const done = s.steps.filter((x) => x.status === 'completed');
  lines.push('## 完了', ...(done.length ? done.map((x) => `- ${stepLine(x)}`) : ['- なし']), '');
  const ing = s.steps.filter((x) => x.status === 'in_progress');
  lines.push('## 進行中', ...(ing.length ? ing.map((x) => `- ${stepLine(x)}`) : ['- なし']), '');
  const broken = [];
  for (const x of ing) {
    const ent = ctxlib.findStep(env.def, x.name);
    if (ent.step.verify && !x.evidence) broken.push(`${x.name}: 検証が未実行`);
    else if (x.evidence && !x.evidence.passed) broken.push(`${x.name}: 検証が不合格（${x.evidence.results.filter((r) => !r.ok).map((r) => r.name).join(', ')}）`);
    if (x.review && x.review.verdict === 'fail') broken.push(`${x.name}: checker の判定が fail（${x.review.note || '所見なし'}）`);
  }
  for (const w of s.work_steps || []) if (w.status === 'active' || w.status === 'blocked') broken.push(`作業項目 #${w.id} が ${w.status}: ${w.title}${w.reason ? `（${w.reason}）` : ''}`);
  for (const sd of env.def.phases.flatMap((p) => p.steps)) {
    if (sd.loop_limit) {
      const c = s.loop_counters[sd.loop_limit.counter] || 0;
      if (c >= (sd.loop_limit.default_max || cfg.DEFAULT_LOOP_MAX)) broken.push(`反復カウンタ ${sd.loop_limit.counter} が上限（${c}）に到達`);
    }
  }
  if (s.clean_state && !s.clean_state.passed) broken.push('clean state が不合格（直近の clean-check）');
  lines.push('## 壊れている / 未検証 / 未解決', ...(broken.length ? broken.map((b) => `- ${b}`) : ['- なし（記録上は）']), '');
  const ws = s.work_steps || [];
  if (ws.length) lines.push(`## 作業項目（VCR=${vcr(ws)}）`, ...ws.map((w) => `- #${w.id} [${w.status}] ${w.title}${w.commit ? `（commit ${w.commit}）` : ''}`), '');
  lines.push('## 次の一手', `- ${nextAction(env)}`, '');
  lines.push('## 再開手順（新しいセッションで）', `1. node <skill>/scripts/workflow-state.cjs resume --feature ${env.feature}`, '2. 全体制御（common）と現在フェーズ・現在ステップの知識だけを、表示順に read → confirm-read し直す（確認済みでも新しいセッションの記憶には無い）', '3. gate-check → start（または続き）', '');
  if (fs.existsSync(path.join(featureDir(env), 'decisions.md'))) lines.push('## 決定ログ', '- decisions.md を読む（なぜそうしたか）', '');
  if (args.note) lines.push('## メモ', args.note, '');
  const file = path.join(featureDir(env), 'handoff.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  save(env, clone(s), 'handoff');
  console.log(`引き継ぎを書き出しました: ${path.relative(env.ctx.projectRoot, file).split(path.sep).join('/')}`);
  return 0;
}

function cmdResume(env, args) {
  cmdShow(env, {});
  const hf = path.join(featureDir(env), 'handoff.md');
  const df = path.join(featureDir(env), 'decisions.md');
  console.log('');
  if (fs.existsSync(hf)) console.log(`--- handoff.md ---\n${fs.readFileSync(hf, 'utf8').trimEnd()}\n`);
  else console.log('(handoff.md はありません。前のセッションは handoff を残していません。show の状態を根拠にしてください)\n');
  if (fs.existsSync(df)) console.log(`--- decisions.md（末尾）---\n${fs.readFileSync(df, 'utf8').trim().split('\n').slice(-20).join('\n')}\n`);
  console.log(`次の一手: ${nextAction(env)}`);
  const nx = nextStepName(env);
  if (nx) console.log(`知識の読み直し: node <skill>/scripts/workflow-context.cjs --workflow ${env.state.workflow} --phase ${nx.phase} --step ${nx.step} --list-knowledge --feature ${env.feature}\n  （common と ${nx.phase} と ${nx.step} の知識を表示順に read → confirm-read。再確認は末尾に記録し直されるので、順番どおりなら段順違反も解消する）`);
  return 0;
}

function cmdMetrics(env, args) {
  const file = path.join(featureDir(env), gate.BLOCK_LOG);
  const blocks = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const byCat = {};
  const bySrc = {};
  for (const b of blocks) {
    for (const c of b.cats) byCat[c] = (byCat[c] || 0) + 1;
    bySrc[b.source] = (bySrc[b.source] || 0) + 1;
  }
  const s = env.state;
  const durations = s.steps.filter((x) => x.started_at && x.completed_at).map((x) => ({ step: x.name, sec: Math.round((Date.parse(x.completed_at) - Date.parse(x.started_at)) / 1000) }));
  const evid = s.steps.filter((x) => x.evidence).map((x) => ({ step: x.name, passed: x.evidence.passed }));
  const out = { workflow: s.workflow, feature: env.feature, blocks_total: blocks.length, blocks_by_category: byCat, blocks_by_source: bySrc, vcr: vcr(s.work_steps || []), loop_counters: s.loop_counters, step_durations_sec: durations, verify: evid, history_events: s.history.length };
  if (args.json) {
    console.log(JSON.stringify(out, null, 2));
    return 0;
  }
  console.log(`metrics ${s.workflow}/${env.feature}`);
  console.log(`  ゲートブロック: ${blocks.length} 件（記録は ${gate.BLOCK_LOG}。gate-check の単独実行は記録しない）`);
  for (const [c, n] of Object.entries(byCat).sort((a, b) => b[1] - a[1])) console.log(`    ${c}: ${n}`);
  console.log(`  作業項目 VCR（検証済み/着手済み）: ${out.vcr}`);
  console.log(`  反復カウンタ: ${JSON.stringify(s.loop_counters)}`);
  for (const d of durations) console.log(`  所要 ${d.step}: ${d.sec}s`);
  console.log('  読み方: 発火の多いゲートは「効いている部品」、一度も発火しない部品は冗長かもしれない（ハーネスの定期見直しの材料。単独の削除判断は失敗の原因分析と併せて行う）');
  return 0;
}

const COMMANDS = {
  show: cmdShow,
  'confirm-read': cmdConfirmRead,
  'refresh-mode': cmdRefreshMode,
  start: cmdStart,
  complete: cmdComplete,
  approve: cmdApprove,
  'loop-incr': cmdLoopIncr,
  'loop-show': cmdLoopShow,
  finish: cmdFinish,
  abort: cmdAbort,
  plan: cmdPlan,
  verify: cmdVerify,
  review: cmdReview,
  'clean-check': cmdCleanCheck,
  'work-add': cmdWorkAdd,
  'work-start': cmdWorkStart,
  'work-verify': cmdWorkVerify,
  'work-block': cmdWorkBlock,
  'work-drop': cmdWorkDrop,
  'work-commit': cmdWorkCommit,
  decide: cmdDecide,
  handoff: cmdHandoff,
  resume: cmdResume,
  metrics: cmdMetrics,
};

/** 終端後も実行できる（読み取り・記録のみ）コマンド */
const AFTER_TERMINAL = ['show', 'loop-show', 'resume', 'metrics', 'handoff', 'decide'];

function main() {
  const args = cfg.parseArgs(process.argv.slice(2), BOOLS);
  const cmd = args._[0];
  if (!cmd || (cmd !== 'init' && !COMMANDS[cmd])) {
    throw new cfg.CliError(1, `使い方: workflow-state.cjs <init|${Object.keys(COMMANDS).join('|')}> --feature <f> [...]\n詳細はこのファイル冒頭のコメント / references/flow-control.md を参照`);
  }
  if (cmd === 'init') return cmdInit(args);
  if (!args.feature) throw new cfg.CliError(1, '--feature は必須です');
  const env = cfg.resolveStateContext(args, process.cwd());
  if (env.state.terminal && !AFTER_TERMINAL.includes(cmd)) {
    throw new cfg.CliError(2, `このワークフローは既に終端 (${env.state.terminal}) です。操作できるのは ${AFTER_TERMINAL.join(' / ')} のみ（作り直すなら init --force）。`);
  }
  return COMMANDS[cmd](env, args);
}

module.exports = { evaluateModes };

if (require.main === module) cfg.runCli(main);
