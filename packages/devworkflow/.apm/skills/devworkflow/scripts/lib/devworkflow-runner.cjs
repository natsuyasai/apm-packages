'use strict';
/**
 * 検証コマンドの実行と証拠の保存（ハーネス側が実行する＝AI の自己申告に頼らない）。
 *
 * - `<...>` 形式の未置換プレースホルダーを含むコマンドは実行しない（雛形のまま動かさせない）。
 * - 実行は projectRoot を cwd とするシェル。タイムアウトあり。出力全文はログファイルへ、末尾だけ返す。
 * - 検証レベルは static（静的解析）→ behavior（テスト・起動）→ system（全体フロー）の順。
 *   下位レベルが失敗したら上位レベルは実行しない（lint が落ちているのに E2E を回さない）。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LEVEL_ORDER = { static: 0, behavior: 1, system: 2 };
const DEFAULT_TIMEOUT_SEC = 300;
const LOG_CAP = 200 * 1024;
const TAIL_CHARS = 1500;

const hasPlaceholder = (cmd) => /<[^<>\n]{1,60}>/.test(cmd);

function runCommand(cmd, { cwd, timeoutSec }) {
  const t0 = Date.now();
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout: (timeoutSec || DEFAULT_TIMEOUT_SEC) * 1000, maxBuffer: 20 * 1024 * 1024 });
  const out = `${r.stdout || ''}${r.stderr ? `\n[stderr]\n${r.stderr}` : ''}`;
  const timedOut = r.error && r.error.code === 'ETIMEDOUT';
  const exit = timedOut ? 124 : r.status === null ? 1 : r.status;
  return { exit, output: out, timedOut: Boolean(timedOut), ms: Date.now() - t0, spawnError: r.error && !timedOut ? String(r.error.message) : null };
}

const tail = (s) => (s.length > TAIL_CHARS ? `…${s.slice(-TAIL_CHARS)}` : s);

/** ログ全文を保存して projectRoot 相対ではなく feature ディレクトリ相対のパスを返す。 */
function saveLog(featureDir, base, text) {
  const dir = path.join(featureDir, 'evidence');
  fs.mkdirSync(dir, { recursive: true });
  const rel = `evidence/${base}.log`;
  fs.writeFileSync(path.join(featureDir, rel), text.length > LOG_CAP ? `${text.slice(0, LOG_CAP)}\n…(truncated)` : text, 'utf8');
  return rel;
}

/**
 * 検証コマンド群をレベル順に実行する。
 * @param checks [{ name, level?, run, timeout_sec?, fix? }]
 * @returns { passed, results:[{name, level, exit, ok, log, ms, fix?, tail}], stoppedAt? }
 */
function runChecks(checks, { cwd, featureDir, logPrefix, now }) {
  const sorted = checks
    .map((c, i) => ({ ...c, level: c.level || 'behavior', _i: i }))
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a._i - b._i);
  const results = [];
  let failedLevel = null;
  for (const c of sorted) {
    if (failedLevel !== null && LEVEL_ORDER[c.level] > failedLevel) {
      results.push({ name: c.name, level: c.level, exit: null, ok: false, skipped: true, at: now() });
      continue;
    }
    if (hasPlaceholder(c.run)) {
      results.push({ name: c.name, level: c.level, exit: null, ok: false, placeholder: true, at: now(), tail: `未置換のプレースホルダーを含むため実行できません: ${c.run}`, ...(c.fix ? { fix: c.fix } : {}) });
      failedLevel = failedLevel === null ? LEVEL_ORDER[c.level] : Math.min(failedLevel, LEVEL_ORDER[c.level]);
      continue;
    }
    const r = runCommand(c.run, { cwd, timeoutSec: c.timeout_sec });
    const ok = r.exit === 0 && !r.spawnError;
    const log = saveLog(featureDir, `${logPrefix}-${c.name}`, `$ ${c.run}\n(exit ${r.exit}${r.timedOut ? ', timeout' : ''}, ${r.ms}ms)\n\n${r.output}`);
    results.push({ name: c.name, level: c.level, exit: r.exit, ok, log, ms: r.ms, at: now(), ...(ok ? {} : { tail: tail(r.output || r.spawnError || ''), ...(c.fix ? { fix: c.fix } : {}) }) });
    if (!ok) failedLevel = failedLevel === null ? LEVEL_ORDER[c.level] : Math.min(failedLevel, LEVEL_ORDER[c.level]);
  }
  return { passed: results.length > 0 && results.every((x) => x.ok), results };
}

/** 失敗内容を「何が・なぜ・どう直すか」の形で表示用に整形する（エージェントが自己修正できる形）。 */
function formatFailures(results) {
  const lines = [];
  for (const r of results) {
    if (r.ok) continue;
    if (r.skipped) {
      lines.push(`  - [${r.level}] ${r.name}: 下位レベルが失敗したため未実行`);
      continue;
    }
    lines.push(`  - [${r.level}] ${r.name}: ${r.placeholder ? '未置換のプレースホルダー' : `exit ${r.exit}`}`);
    if (r.tail) lines.push(...r.tail.split('\n').slice(-12).map((l) => `      | ${l}`));
    if (r.log) lines.push(`      ログ全文: ${r.log}`);
    if (r.fix) lines.push(`      → 対処: ${r.fix}`);
  }
  return lines.join('\n');
}

/** パターン禁止チェック（デバッグコード・一時ファイルの取り残し等の機械検出）。 */
function scanForbidden(rules, projectRoot) {
  const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
  const findings = [];
  for (const rule of rules) {
    const re = new RegExp(rule.pattern);
    const exts = rule.ext ? new Set(rule.ext.map((e) => e.toLowerCase())) : null;
    const roots = (rule.paths && rule.paths.length ? rule.paths : ['.']).map((p) => path.resolve(projectRoot, p));
    const walk = (p) => {
      let st;
      try {
        st = fs.statSync(p);
      } catch (_) {
        // 走査対象が存在しない（パスの typo・未置換のプレースホルダー）は、黙って合格させず違反として扱う
        findings.push({ rule: rule.name, file: path.relative(projectRoot, p).split(path.sep).join('/'), line: 0, text: '走査対象パスが存在しません（forbid.paths を確認）', fix: rule.fix });
        return;
      }
      if (st.isDirectory()) {
        for (const ent of fs.readdirSync(p)) if (!SKIP.has(ent) && !ent.startsWith('.workflow-')) walk(path.join(p, ent));
        return;
      }
      if (st.size > 1024 * 1024 || (exts && !exts.has(path.extname(p).toLowerCase()))) return;
      let text;
      try {
        text = fs.readFileSync(p, 'utf8');
      } catch (_) {
        return;
      }
      text.split(/\r?\n/).forEach((line, i) => {
        if (re.test(line)) findings.push({ rule: rule.name, file: path.relative(projectRoot, p).split(path.sep).join('/'), line: i + 1, text: line.trim().slice(0, 100), fix: rule.fix });
      });
    };
    roots.forEach(walk);
  }
  return findings;
}

module.exports = { LEVEL_ORDER, DEFAULT_TIMEOUT_SEC, hasPlaceholder, runCommand, runChecks, formatFailures, scanForbidden };
