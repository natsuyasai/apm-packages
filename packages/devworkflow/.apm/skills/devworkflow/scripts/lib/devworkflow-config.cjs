'use strict';
/**
 * devworkflow 共通ローダー。
 * - 設定 (devworkflow.config.yaml) の上方探索
 * - ワークフロー定義の解決（外部 workflowsDir → 内蔵 workflows/ の順）
 * - 状態ファイルの所在解決
 * - JSON Schema 検証、CLI 共通部品（引数解析・終了コード）
 *
 * 解決基準:
 *   スキーマ・内蔵 workflows は __dirname 基準（cwd 非依存）。
 *   外部ワークフロー・状態ファイル・成果物は projectRoot 基準
 *   （projectRoot = config のあるディレクトリ。config が無ければ cwd）。
 */
const fs = require('fs');
const path = require('path');

const SKILL_ROOT = path.resolve(__dirname, '..', '..');
const BUILTIN_WORKFLOWS_DIR = path.join(SKILL_ROOT, 'workflows');
const SCHEMA_DIR = path.join(BUILTIN_WORKFLOWS_DIR, 'schema');
const CONFIG_FILE = 'devworkflow.config.yaml';
const STATE_FILE = '.workflow-state.json';
const TERMINALS = ['COMPLETE', 'ABORT'];
const DEFAULT_SPEC_ROOT = 'specs';
const DEFAULT_LOOP_MAX = 5;

/** exit code 契約: 0 OK / 1 使用法・未定義名・内部エラー / 2 ゲートブロック・見出し不一致 / 3 ループ上限到達 */
class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.exitCode = code;
  }
}

function runCli(main) {
  try {
    process.exitCode = main() || 0;
  } catch (e) {
    if (e instanceof CliError) {
      if (e.message) console.error(e.message);
      process.exitCode = e.exitCode;
    } else {
      console.error(e && e.stack ? e.stack : String(e));
      process.exitCode = 1;
    }
  }
}

function requireDep(name) {
  try {
    return require(name);
  } catch (e) {
    if (e.code === 'MODULE_NOT_FOUND') {
      throw new CliError(1, `依存パッケージ ${name} が未インストールです。${SKILL_ROOT} で \`npm install\` を実行してください。`);
    }
    throw e;
  }
}

function readYaml(file) {
  return requireDep('js-yaml').load(fs.readFileSync(file, 'utf8'));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** `--k v` / `--k=v` / 真偽フラグ(booleans に列挙)。位置引数は _ に入る。 */
function parseArgs(argv, booleans = []) {
  const bool = new Set(booleans);
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      out._.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    if (eq > 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
      continue;
    }
    const key = a.slice(2);
    if (bool.has(key)) {
      out[key] = true;
    } else {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new CliError(1, `--${key} に値がありません`);
      }
      out[key] = next;
      i++;
    }
  }
  return out;
}

function need(args, key) {
  if (args[key] === undefined || args[key] === true || args[key] === '') {
    throw new CliError(1, `--${key} は必須です`);
  }
  return args[key];
}

const _validators = new Map();
function validateSchema(schemaFile, data) {
  let v = _validators.get(schemaFile);
  if (!v) {
    const Ajv = requireDep('ajv');
    const ajv = new Ajv({ allErrors: true, strict: false });
    v = ajv.compile(readJson(path.join(SCHEMA_DIR, schemaFile)));
    _validators.set(schemaFile, v);
  }
  if (v(data)) return [];
  return v.errors.map((e) => `${e.instancePath || '/'} ${e.message}${e.params && e.params.additionalProperty ? ` (${e.params.additionalProperty})` : ''}`);
}

function findConfigPath(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    const p = path.join(dir, CONFIG_FILE);
    if (fs.existsSync(p)) return p;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** → { cwd, config|null, configPath|null, projectRoot } */
function loadContext(cwd) {
  const base = path.resolve(cwd || process.cwd());
  const configPath = findConfigPath(base);
  let config = null;
  if (configPath) {
    config = readYaml(configPath) || {};
    const errs = validateSchema('devworkflow-config.schema.json', config);
    if (errs.length) throw new CliError(1, `${configPath} が不正です:\n  ${errs.join('\n  ')}`);
  }
  return {
    cwd: base,
    config,
    configPath,
    projectRoot: configPath ? path.dirname(configPath) : base,
  };
}

function workflowsDirs(ctx) {
  const dirs = [];
  if (ctx.config && ctx.config.workflowsDir) dirs.push(path.resolve(path.dirname(ctx.configPath), ctx.config.workflowsDir));
  dirs.push(BUILTIN_WORKFLOWS_DIR);
  return dirs;
}

function listWorkflows(ctx) {
  const seen = new Map();
  for (const root of workflowsDirs(ctx)) {
    if (!fs.existsSync(root)) continue;
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('_') || ent.name === 'schema') continue;
      const dir = path.join(root, ent.name);
      if (fs.existsSync(path.join(dir, 'devworkflow.yaml')) && !seen.has(ent.name)) seen.set(ent.name, dir);
    }
  }
  return [...seen].map(([name, dir]) => ({ name, dir }));
}

function findWorkflowDir(ctx, name) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(name)) throw new CliError(1, `不正なワークフロー名: ${name}`);
  for (const root of workflowsDirs(ctx)) {
    const dir = path.join(root, name);
    if (fs.existsSync(path.join(dir, 'devworkflow.yaml'))) return dir;
  }
  throw new CliError(1, `ワークフロー '${name}' が見つかりません（探索先: ${workflowsDirs(ctx).join(', ')}）`);
}

function specRootFor(ctx, def) {
  const v = (def.cross_cutting && def.cross_cutting.spec_root) || (ctx.config && ctx.config.specRoot) || DEFAULT_SPEC_ROOT;
  return path.resolve(ctx.projectRoot, v);
}

/** スキーマ検証つきでワークフロー定義を読み込む。 */
function loadWorkflow(name, cwd) {
  const ctx = loadContext(cwd);
  const dir = findWorkflowDir(ctx, name);
  const yamlPath = path.join(dir, 'devworkflow.yaml');
  const def = readYaml(yamlPath);
  const errs = validateSchema('devworkflow.schema.json', def);
  if (errs.length) throw new CliError(1, `${yamlPath} がスキーマに適合しません:\n  ${errs.join('\n  ')}\n  → node scripts/validate-workflow.cjs --workflow ${name}`);
  return { ctx, def, dir, yamlPath, specRoot: specRootFor(ctx, def) };
}

function expandFeature(str, feature) {
  return String(str).split('{feature}').join(feature);
}

function validateFeatureName(feature) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(feature) || feature.includes('..')) {
    throw new CliError(1, `不正な feature 名: ${feature}（英数字・._- のみ）`);
  }
}

/** 状態ファイルが置かれうる spec_root（config / 既定 / 各ワークフロー定義）。 */
function candidateSpecRoots(ctx) {
  const roots = new Set();
  roots.add(path.resolve(ctx.projectRoot, (ctx.config && ctx.config.specRoot) || DEFAULT_SPEC_ROOT));
  for (const wf of listWorkflows(ctx)) {
    try {
      const def = readYaml(path.join(wf.dir, 'devworkflow.yaml'));
      if (def && def.cross_cutting && def.cross_cutting.spec_root) roots.add(path.resolve(ctx.projectRoot, def.cross_cutting.spec_root));
    } catch (_) {
      /* 壊れた定義は無視（validate-workflow が検出する） */
    }
  }
  return [...roots];
}

/** 実在する全状態ファイル（mtime 降順）。 */
function allStates(ctx) {
  const found = [];
  for (const root of candidateSpecRoots(ctx)) {
    if (!fs.existsSync(root)) continue;
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const statePath = path.join(root, ent.name, STATE_FILE);
      if (fs.existsSync(statePath)) found.push({ feature: ent.name, statePath, specRoot: root, mtimeMs: fs.statSync(statePath).mtimeMs });
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function locateState(ctx, feature) {
  return allStates(ctx).find((s) => s.feature === feature) || null;
}

/** 状態ファイルから workflow を自動解決して必要な文脈をまとめて返す。 */
function resolveStateContext(args, cwd) {
  const feature = need(args, 'feature');
  validateFeatureName(feature);
  const ctx = loadContext(cwd);
  const loc = locateState(ctx, feature);
  if (!loc) throw new CliError(1, `feature '${feature}' の状態ファイルがありません。先に init を実行してください。`);
  const state = readJson(loc.statePath);
  if (typeof args.workflow === 'string' && args.workflow !== state.workflow) {
    throw new CliError(1, `--workflow ${args.workflow} は状態ファイルの workflow (${state.workflow}) と一致しません`);
  }
  const wf = loadWorkflow(state.workflow, cwd);
  return { ...wf, feature, state, statePath: loc.statePath, specRoot: loc.specRoot };
}

function now() {
  return new Date().toISOString();
}

module.exports = {
  SKILL_ROOT,
  BUILTIN_WORKFLOWS_DIR,
  SCHEMA_DIR,
  CONFIG_FILE,
  STATE_FILE,
  TERMINALS,
  DEFAULT_SPEC_ROOT,
  DEFAULT_LOOP_MAX,
  CliError,
  runCli,
  requireDep,
  readYaml,
  readJson,
  parseArgs,
  need,
  validateSchema,
  findConfigPath,
  loadContext,
  workflowsDirs,
  listWorkflows,
  findWorkflowDir,
  specRootFor,
  loadWorkflow,
  expandFeature,
  validateFeatureName,
  candidateSpecRoots,
  allStates,
  locateState,
  resolveStateContext,
  now,
};
