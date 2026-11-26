#!/usr/bin/env node
'use strict';
/**
 * フェーズ断面の抽出 / 知識ロード対象の段順解決。
 *
 *   node scripts/workflow-context.cjs --workflow <名> [--phase <phase>] [--step <step>] --list-knowledge [--feature <f>] [--json]
 *   node scripts/workflow-context.cjs --workflow <名> --phase <phase>          # フェーズ断面(JSON)
 *   node scripts/workflow-context.cjs --list-workflows                          # 利用可能なワークフロー一覧
 *
 * 知識は 3 層（common=全体制御 / phase=フェーズ / phase/step=作業）。層ごとに段(stage)へ分かれ、
 * 出力順＝読む順。見出しは意図的に出力しない（読まずに confirm-read できないようにするため）。
 */
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/devworkflow-config.cjs');

const SCOPES = ['common', 'phase', 'phase/step'];

const toPosix = (p) => p.split(path.sep).join('/');

function safeJoin(base, rel) {
  if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) {
    throw new cfg.CliError(1, `不正なパス（絶対パス・.. は不可）: ${rel}`);
  }
  return path.join(base, rel);
}

function listMd(dir, recursive) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  const out = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) {
        if (recursive) walk(p);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        out.push(p);
      }
    }
  };
  walk(dir);
  return out;
}

/** パス記法: x.md=ファイル1件 / dir/=直下 md のみ / dir/**=配下 md を再帰全件。→ ワークフローディレクトリ相対(posix)の配列 */
function expandPattern(wfDir, pattern) {
  let files;
  if (pattern.endsWith('/**')) {
    files = listMd(safeJoin(wfDir, pattern.slice(0, -3)), true);
  } else if (pattern.endsWith('/')) {
    files = listMd(safeJoin(wfDir, pattern.slice(0, -1)), false);
  } else {
    const abs = safeJoin(wfDir, pattern);
    files = fs.existsSync(abs) && fs.statSync(abs).isFile() ? [abs] : [];
  }
  return files.map((f) => toPosix(path.relative(wfDir, f))).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function normalizeStages(knowledge) {
  if (!knowledge || !knowledge.sequence) return [];
  return knowledge.sequence.map((s) => (Array.isArray(s) ? s : [s]));
}

/** → [{ stage(1始まり), patterns, files }]。同一 knowledge 内の重複ファイルは最初の段のみ。 */
function resolveStages(wfDir, knowledge) {
  const seen = new Set();
  return normalizeStages(knowledge).map((patterns, i) => {
    const files = [];
    for (const pat of patterns) {
      for (const f of expandPattern(wfDir, pat)) {
        if (!seen.has(f)) {
          seen.add(f);
          files.push(f);
        }
      }
    }
    return { stage: i + 1, patterns, files };
  });
}

function flatSteps(def) {
  const out = [];
  def.phases.forEach((phase, pi) => (phase.steps || []).forEach((step, si) => out.push({ phase, step, pi, si })));
  return out;
}

const findPhase = (def, name) => def.phases.find((p) => p.name === name) || null;
const findStep = (def, name) => flatSteps(def).find((x) => x.step.name === name) || null;

/** 読込対象を common → phase → phase/step の順、各層は段順に並べる。 */
function listKnowledge(def, wfDir, { phase, step } = {}) {
  const entries = [];
  const push = (scope, knowledge, extra) => {
    for (const st of resolveStages(wfDir, knowledge)) {
      for (const key of st.files) entries.push({ key, scope, stage: st.stage, ...extra });
    }
  };
  push('common', def.cross_cutting && def.cross_cutting.knowledge, {});
  let phaseDef = null;
  if (phase) {
    phaseDef = findPhase(def, phase);
    if (!phaseDef) throw new cfg.CliError(1, `未定義のフェーズ: ${phase}`);
    push('phase', phaseDef.knowledge, { phase });
  }
  if (step) {
    const ent = findStep(def, step);
    if (!ent) throw new cfg.CliError(1, `未定義のステップ: ${step}`);
    if (phaseDef && ent.phase.name !== phase) throw new cfg.CliError(1, `ステップ ${step} はフェーズ ${phase} に属しません（属するのは ${ent.phase.name}）`);
    push('phase/step', ent.step.knowledge, { phase: ent.phase.name, step });
  }
  return entries.map((e, i) => ({ ordinal: i + 1, ...e }));
}

/** 実ファイルの先頭見出し。最初の `#` 行（コードフェンス内は除く）。無ければ先頭の非空行の先頭 80 文字。 */
function readHeading(absFile) {
  const lines = fs.readFileSync(absFile, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  let fence = false;
  let firstNonEmpty = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (line.trim() === '') continue;
    if (firstNonEmpty === null) firstNonEmpty = line;
    if (line.startsWith('#')) return line;
  }
  return firstNonEmpty === null ? '' : firstNonEmpty.trim().slice(0, 80);
}

const sameEntry = (e, r) =>
  r.key === e.key && r.scope === e.scope && r.stage === e.stage && (e.scope === 'common' || r.phase === e.phase) && (e.scope !== 'phase/step' || r.step === e.step);

function main() {
  const args = cfg.parseArgs(process.argv.slice(2), ['list-knowledge', 'list-workflows', 'json']);
  const cwd = process.cwd();

  if (args['list-workflows']) {
    const ctx = cfg.loadContext(cwd);
    const list = cfg.listWorkflows(ctx);
    if (args.json) console.log(JSON.stringify(list.map((w) => w.name)));
    else if (!list.length) console.log('(ワークフローがありません。workflows/_template を workflows/<名>/ にコピーして作成)');
    else list.forEach((w) => console.log(`${w.name}\t${w.dir}`));
    return 0;
  }

  const name = cfg.need(args, 'workflow');
  const wf = cfg.loadWorkflow(name, cwd);
  const { def, dir } = wf;

  let phase = args.phase;
  const step = args.step;
  if (step && !phase) {
    const ent = findStep(def, step);
    if (!ent) throw new cfg.CliError(1, `未定義のステップ: ${step}`);
    phase = ent.phase.name;
  }

  if (args['list-knowledge']) {
    const entries = listKnowledge(def, dir, { phase, step });
    let confirmed = null;
    if (args.feature) {
      const loc = cfg.locateState(wf.ctx, args.feature);
      if (!loc) throw new cfg.CliError(1, `feature '${args.feature}' の状態ファイルがありません`);
      let state = cfg.readJson(loc.statePath);
      // 完了済みステップへの再着手（手戻り）は、ゲートと同じリセット後の状態で「確認済」を判定する（循環 require を避け遅延読込）
      const target = step && state.steps.find((s) => s.name === step);
      if (target && target.status === 'completed') state = require('./workflow-gate-check.cjs').resetFrom(def, state, step).state;
      confirmed = (e) => state.reads_confirmed.some((r) => sameEntry(e, r));
    }
    if (args.json) {
      console.log(JSON.stringify(entries.map((e) => ({ ...e, confirmed: confirmed ? confirmed(e) : undefined })), null, 2));
      return 0;
    }
    console.log(`# 知識ロード順 workflow=${name}${phase ? ` phase=${phase}` : ''}${step ? ` step=${step}` : ''}（上から順に read → confirm-read）`);
    if (!entries.length) console.log('(読み込む知識はありません)');
    for (const e of entries) {
      const mark = confirmed ? (confirmed(e) ? ' [確認済]' : ' [未確認]') : '';
      // confirm-read にはここに表示された scope / stage / phase / step / key をそのまま渡す
      console.log(`${String(e.ordinal).padStart(2)}. scope=${e.scope} stage=${e.stage}${e.phase ? ` phase=${e.phase}` : ''}${e.step ? ` step=${e.step}` : ''} key=${e.key}${mark}`);
    }
    console.log(`# 各 md は workflow ディレクトリ基準: ${dir}`);
    return 0;
  }

  if (phase) {
    const p = findPhase(def, phase);
    if (!p) throw new cfg.CliError(1, `未定義のフェーズ: ${phase}`);
    console.log(JSON.stringify({ workflow: name, initial_phase: def.initial_phase, phase: p, agents: def.agents || {} }, null, 2));
    return 0;
  }

  console.log(
    JSON.stringify(
      {
        workflow: name,
        description: def.description || '',
        initial_phase: def.initial_phase,
        phases: def.phases.map((p) => ({ name: p.name, title: p.title || '', steps: p.steps.map((s) => ({ name: s.name, owner: s.owner, title: s.title })) })),
      },
      null,
      2
    )
  );
  return 0;
}

module.exports = { SCOPES, expandPattern, normalizeStages, resolveStages, listKnowledge, readHeading, flatSteps, findPhase, findStep, sameEntry };

if (require.main === module) cfg.runCli(main);
