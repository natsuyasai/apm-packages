#!/usr/bin/env node
'use strict';
/**
 * devworkflow.yaml の静的検証（作成・修正のたびに実行する）。
 *
 *   node scripts/validate-workflow.cjs --workflow <名>
 *   node scripts/validate-workflow.cjs --all
 *   node scripts/validate-workflow.cjs --file <devworkflow.yaml> [--no-paths]   # 配置前の記法例など。--no-paths は知識パス実在検証を省く
 *
 * 検証: スキーマ適合 / 名前一致・一意 / 参照実在（初期フェーズ・遷移先・知識パス・追加ゲート）/
 *       遷移の到達性 / mode・フラグの整合 / delegate 突合 / loop カウンタの一意性 / config（あれば）
 * exit 0 = OK / exit 1 = エラーあり
 */
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/devworkflow-config.cjs');
const runner = require('./lib/devworkflow-runner.cjs');
const ctxlib = require('./workflow-context.cjs');

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * @param wf   { def, dir, yamlPath, ... }  loadWorkflow の戻り、または { def, dir } 相当
 * @param opts { paths: boolean(既定 true) }
 * @returns { errors[], warnings[] }
 */
function validateWorkflowDef(wf, opts = {}) {
  const checkPaths = opts.paths !== false;
  const { def, dir } = wf;
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);

  const schemaErrs = cfg.validateSchema('devworkflow.schema.json', def);
  if (schemaErrs.length) return { errors: schemaErrs.map((e) => `スキーマ: ${e}`), warnings };

  if (opts.dirName && def.name !== opts.dirName) err(`name '${def.name}' がディレクトリ名 '${opts.dirName}' と一致しません`);
  if (def.name === 'schema') err("name に 'schema' は使えません（予約）");

  const phaseNames = new Set();
  const stepNames = new Set();
  const counters = new Map();
  const variables = new Set();
  const flagNames = new Set();
  const agents = def.agents || {};

  for (const p of def.phases) {
    if (phaseNames.has(p.name)) err(`フェーズ名が重複しています: ${p.name}`);
    phaseNames.add(p.name);
    if (cfg.TERMINALS.includes(p.name)) err(`フェーズ名に予約語は使えません: ${p.name}`);
    if (p.mode_decision) {
      const v = p.mode_decision.variable;
      if (variables.has(v)) err(`mode_decision.variable が重複しています: ${v}`);
      variables.add(v);
      for (const [i, r] of p.mode_decision.rules.entries()) {
        const n = (r.when_exists !== undefined ? 1 : 0) + (r.when_flag !== undefined ? 1 : 0);
        if (n !== 1) err(`フェーズ ${p.name} の mode_decision.rules[${i}] は when_exists / when_flag のどちらか一方を指定してください`);
        if (r.when_flag !== undefined) flagNames.add(r.when_flag);
      }
    }
    for (const s of p.steps) {
      if (stepNames.has(s.name)) err(`ステップ名が workflow 内で重複しています: ${s.name}`);
      stepNames.add(s.name);
      if (cfg.TERMINALS.includes(s.name)) err(`ステップ名に予約語は使えません: ${s.name}`);
      if (s.loop_limit) {
        if (counters.has(s.loop_limit.counter)) err(`loop_limit.counter '${s.loop_limit.counter}' が複数ステップ（${counters.get(s.loop_limit.counter)} / ${s.name}）で使われています`);
        counters.set(s.loop_limit.counter, s.name);
      }
    }
  }

  if (!phaseNames.has(def.initial_phase)) err(`initial_phase '${def.initial_phase}' に対応するフェーズがありません`);

  // 遷移先・条件変数
  for (const p of def.phases) {
    for (const r of p.rules || []) {
      if (!phaseNames.has(r.next) && !cfg.TERMINALS.includes(r.next)) err(`フェーズ ${p.name} の rules[].next '${r.next}' はフェーズでも終端(COMPLETE/ABORT)でもありません`);
      if (r.when && !variables.has(r.when.variable)) err(`フェーズ ${p.name} の rules[].when.variable '${r.when.variable}' はどの mode_decision.variable にもありません`);
    }
  }

  // ステップ詳細
  for (const p of def.phases) {
    for (const s of p.steps) {
      const at = `ステップ ${s.name}`;
      if (s.owner === 'sub' && !s.delegate) err(`${at}: owner: sub には delegate（agents の論理名）が必須です`);
      if (s.owner === 'main' && s.delegate) err(`${at}: owner: main に delegate は指定できません（委譲するなら owner: sub）`);
      if (s.delegate && !agents[s.delegate]) err(`${at}: delegate '${s.delegate}' が agents に定義されていません`);
      if (s.checker) {
        if (!agents[s.checker]) err(`${at}: checker '${s.checker}' が agents に定義されていません`);
        if (s.checker === s.delegate) err(`${at}: checker は delegate と別の agents 名にしてください（作る人と確かめる人を分ける）`);
      }
      if (s.verify) {
        const names = new Set();
        for (const c of s.verify) {
          if (names.has(c.name)) err(`${at}: verify の name が重複しています: ${c.name}`);
          names.add(c.name);
          if (runner.hasPlaceholder(c.run)) warnings.push(`${at}: verify '${c.name}' に未置換のプレースホルダー <...> があります（実行時に拒否されます）: ${c.run}`);
        }
      }
      if (s.owner === 'sub' && !s.verify && !s.checker) warnings.push(`${at}: 委譲ステップに verify も checker もありません（委譲先の「できた」を鵜呑みにする構成。検証コマンドか独立レビューを付けてください）`);
      for (const o of s.outputs || []) {
        if (path.isAbsolute(o.path) || o.path.split(/[\\/]/).includes('..')) err(`${at}: outputs.path に絶対パス・.. は使えません: ${o.path}`);
        if (o.approval_optional_when) {
          if (o.approval !== 'required') warnings.push(`${at}: approval_optional_when は approval: required のときだけ意味を持ちます (${o.path})`);
          if (!variables.has(o.approval_optional_when.variable)) err(`${at}: approval_optional_when.variable '${o.approval_optional_when.variable}' がどの mode_decision.variable にもありません`);
        }
      }
      const g = s.gate || {};
      for (const rs of g.requires_steps || []) {
        if (!stepNames.has(rs)) err(`${at}: gate.requires_steps '${rs}' は存在しないステップです`);
        if (rs === s.name) err(`${at}: gate.requires_steps に自分自身は指定できません`);
      }
    }
  }
  for (const [name, agent] of Object.entries(agents)) {
    if (agent.mode === 'dedicated' && !agent.agent) err(`agents.${name}: mode: dedicated には agent（専用エージェント名）が必須です`);
    if (agent.mode === 'default-subagent' && agent.agent) warnings.push(`agents.${name}: default-subagent では agent は使われません`);
  }
  for (const [name] of Object.entries(agents)) {
    if (!ctxlibUsesAgent(def, name)) warnings.push(`agents.${name} はどのステップの delegate からも参照されていません`);
  }

  // 到達性（initial_phase から rules / 定義順で辿る）
  if (phaseNames.has(def.initial_phase)) {
    const idx = new Map(def.phases.map((p, i) => [p.name, i]));
    const seen = new Set();
    let reachesComplete = false;
    const walk = (name) => {
      if (seen.has(name)) return;
      seen.add(name);
      const p = def.phases[idx.get(name)];
      const nexts = p.rules && p.rules.length ? p.rules.map((r) => r.next) : [idx.get(name) + 1 < def.phases.length ? def.phases[idx.get(name) + 1].name : 'COMPLETE'];
      for (const n of nexts) {
        if (n === 'COMPLETE') reachesComplete = true;
        else if (idx.has(n)) walk(n);
      }
    };
    walk(def.initial_phase);
    for (const p of def.phases) if (!seen.has(p.name)) err(`フェーズ ${p.name} は initial_phase から到達できません`);
    if (!reachesComplete) err('COMPLETE へ到達する遷移がありません（最後のフェーズに rules を書くなら next: COMPLETE を含める）');
  }

  // 知識パス
  if (checkPaths) {
    const checkKnowledge = (label, knowledge) => {
      if (!knowledge) return;
      for (const [i, stage] of ctxlib.normalizeStages(knowledge).entries()) {
        for (const pat of stage) {
          try {
            if (!ctxlib.expandPattern(dir, pat).length) err(`${label} knowledge.sequence[${i}] '${pat}' に該当する md がありません`);
          } catch (e) {
            err(`${label} knowledge.sequence[${i}] '${pat}': ${e.message}`);
          }
        }
      }
    };
    checkKnowledge('cross_cutting', def.cross_cutting && def.cross_cutting.knowledge);
    for (const p of def.phases) {
      checkKnowledge(`フェーズ ${p.name}`, p.knowledge);
      for (const s of p.steps) checkKnowledge(`ステップ ${s.name}`, s.knowledge);
    }
    if (!errors.length) lintKnowledge(wf, warnings, opts.lint);
  }
  designWarnings(def, warnings);
  return { errors, warnings };
}

function ctxlibUsesAgent(def, name) {
  return def.phases.some((p) => p.steps.some((s) => s.delegate === name || s.checker === name));
}

/** clean_state / verify 全体の設計チェック（警告）。 */
function designWarnings(def, warnings) {
  const hasVerify = def.phases.some((p) => p.steps.some((s) => s.verify));
  if (!hasVerify) warnings.push('ワークフロー全体に verify（検証コマンド）が 1 つもありません。完了が「成果物の実在と承認」だけで判定されます（検証ギャップ: 動いていないものを完了と宣言しうる）');
  const cs = def.cross_cutting && def.cross_cutting.clean_state;
  if (!cs) {
    warnings.push('cross_cutting.clean_state がありません。セッション終了時のビルド・テスト・取り残し・起動経路を機械検証できません');
  } else {
    const dims = new Set((cs.checks || []).map((c) => c.dimension).filter(Boolean));
    for (const d of ['build', 'tests', 'startup']) if (!dims.has(d)) warnings.push(`clean_state.checks に dimension: ${d} の検証がありません`);
  }
}

/** 知識 md の肥大化チェック（警告）。1 ファイルの行数と、1 ステップ着手時に読む合計行数。 */
function lintKnowledge(wf, warnings, limits) {
  const maxFile = (limits && limits.maxKnowledgeLines) || 150;
  const maxCtx = (limits && limits.maxContextLines) || 400;
  const lines = new Map();
  const count = (key) => {
    if (!lines.has(key)) lines.set(key, fs.readFileSync(path.join(wf.dir, key), 'utf8').split('\n').length);
    return lines.get(key);
  };
  const keys = new Set();
  for (const p of wf.def.phases) {
    for (const s of p.steps) {
      const entries = ctxlib.listKnowledge(wf.def, wf.dir, { phase: p.name, step: s.name });
      let total = 0;
      for (const e of entries) {
        keys.add(e.key);
        total += count(e.key);
      }
      if (total > maxCtx) warnings.push(`ステップ ${s.name} の着手時に読む知識が合計 ${total} 行あります（目安 ${maxCtx} 行）。コンテキストを圧迫し、重要な指示が埋もれます。分割・削減・段の見直しを検討してください`);
    }
  }
  for (const k of keys) if (count(k) > maxFile) warnings.push(`知識 ${k} が ${count(k)} 行あります（目安 ${maxFile} 行）。肥大化した指示ファイルは重要な規則が中盤で埋もれます。トピックごとに分割してください`);
}

function report(label, res) {
  if (res.errors.length) {
    console.error(`NG ${label}`);
    res.errors.forEach((e) => console.error(`  - ${e}`));
  } else {
    console.log(`OK ${label}`);
  }
  res.warnings.forEach((w) => console.log(`  (warn) ${w}`));
}

function main() {
  const args = cfg.parseArgs(process.argv.slice(2), ['all', 'no-paths']);
  const cwd = process.cwd();
  const ctx = cfg.loadContext(cwd); // config があればここで検証される
  if (ctx.configPath) console.log(`OK config ${ctx.configPath}`);
  let failed = false;

  if (args.file) {
    const yamlPath = path.resolve(cwd, args.file);
    const def = cfg.readYaml(yamlPath);
    const res = validateWorkflowDef({ def, dir: path.dirname(yamlPath) }, { paths: !args['no-paths'] });
    report(yamlPath, res);
    return res.errors.length ? 1 : 0;
  }

  let targets;
  if (args.all) {
    targets = cfg.listWorkflows(ctx).map((w) => w.name);
    if (!targets.length) console.log('(検証対象のワークフローがありません)');
  } else {
    targets = [cfg.need(args, 'workflow')];
  }
  for (const name of targets) {
    const dir = cfg.findWorkflowDir(ctx, name);
    const yamlPath = path.join(dir, 'devworkflow.yaml');
    const def = cfg.readYaml(yamlPath);
    const res = validateWorkflowDef({ def, dir, yamlPath }, { dirName: name, lint: ctx.config && ctx.config.lint });
    report(name, res);
    if (res.errors.length) failed = true;
  }
  return failed ? 1 : 0;
}

module.exports = { validateWorkflowDef };

if (require.main === module) cfg.runCli(main);
