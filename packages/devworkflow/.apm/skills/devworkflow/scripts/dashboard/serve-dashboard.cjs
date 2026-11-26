#!/usr/bin/env node
'use strict';
/**
 * 進捗ダッシュボードのローカルサーバー（127.0.0.1 のみ）。状態ファイルをブラウザでライブ表示する。
 * 表示: 進捗概要 / 作業ステップ / コミット状況 / 更新履歴
 *
 *   node scripts/dashboard/serve-dashboard.cjs <feature>  [--port 8787]
 *   node scripts/dashboard/serve-dashboard.cjs <フォルダパス> [--port 8787]   # そのフォルダを cwd として探索
 *   node scripts/dashboard/serve-dashboard.cjs                                # cwd 配下の全 feature
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');
const cfg = require('../lib/devworkflow-config.cjs');

const PAGE = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>devworkflow 進捗</title>
<style>
:root{--bg:#fff;--fg:#1f2328;--mut:#656d76;--line:#d0d7de;--ok:#1a7f37;--wip:#9a6700;--ng:#cf222e;--card:#f6f8fa}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--mut:#8b949e;--line:#30363d;--ok:#3fb950;--wip:#d29922;--ng:#f85149;--card:#161b22}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 system-ui,sans-serif}
main{max-width:960px;margin:0 auto;padding:16px}
h1{font-size:20px}h2{font-size:16px;border-bottom:1px solid var(--line);padding-bottom:4px;margin-top:24px}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px;margin:8px 0}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid var(--line);padding:4px 8px;text-align:left;vertical-align:top}
.s-completed,.s-done,.s-passing{color:var(--ok)}.s-in_progress,.s-active{color:var(--wip)}.s-pending,.s-not_started,.s-dropped{color:var(--mut)}.s-blocked,.s-fail{color:var(--ng)}.t-ABORT{color:var(--ng)}.t-COMPLETE{color:var(--ok)}
.bar{height:8px;background:var(--line);border-radius:4px;overflow:hidden}.bar>i{display:block;height:100%;background:var(--ok)}
code{font-family:ui-monospace,monospace;font-size:12px}.mut{color:var(--mut)}
</style></head><body><main><h1>devworkflow 進捗 <small class="mut" id="ts"></small></h1><div id="root">読み込み中…</div></main>
<script>
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e};
function table(head,rows){const t=el('table');const tr=el('tr');head.forEach(h=>tr.append(el('th','',h)));t.append(tr);rows.forEach(r=>{const row=el('tr');r.forEach(c=>{const td=el('td');if(c&&c.cls){td.className=c.cls;td.textContent=c.text}else td.textContent=c==null?'':c;row.append(td)});t.append(row)});return t}
function render(data){
  const root=document.getElementById('root');root.replaceChildren();
  document.getElementById('ts').textContent=new Date().toLocaleTimeString();
  if(!data.features.length){root.append(el('p','mut','状態ファイルが見つかりません（init 前）'));return}
  for(const f of data.features){
    const s=f.state,card=el('div','card');
    const done=s.steps.filter(x=>x.status==='completed').length,total=s.steps.length;
    root.append(el('h2','',s.workflow+' / '+s.feature));
    const head=el('div');head.append(el('span','',' 現在: '+s.current.phase+' / '+(s.current.step||'-')+'  '));
    if(s.terminal){head.append(el('strong','t-'+s.terminal,'['+s.terminal+(s.terminal_reason?': '+s.terminal_reason:'')+']'))}
    card.append(head);
    const bar=el('div','bar');const i=el('i');i.style.width=(total?done*100/total:0)+'%';bar.append(i);card.append(bar);
    card.append(el('div','mut',done+' / '+total+' ステップ完了  mode: '+JSON.stringify(s.mode_results)+'  loop: '+JSON.stringify(s.loop_counters)));
    root.append(card);
    root.append(el('h3','','進捗概要'));
    root.append(table(['フェーズ','ステップ','状態','検証','レビュー','担当エージェント','承認'],s.steps.map(x=>[x.phase,x.name,{text:x.status,cls:'s-'+x.status},x.evidence?{text:x.evidence.passed?'pass':'FAIL',cls:x.evidence.passed?'s-passing':'s-fail'}:'',x.review?{text:x.review.verdict+' ('+x.review.by+')',cls:x.review.verdict==='pass'?'s-passing':'s-fail'}:'',x.agent||'',Object.keys(x.outputs_approved).filter(k=>x.outputs_approved[k]).join(', ')])));
    const ws=s.work_steps||[],st=ws.filter(w=>['active','blocked','passing'].includes(w.status)).length,ps=ws.filter(w=>w.status==='passing').length;
    root.append(el('h3','','作業項目（機能リスト） VCR '+(st?ps+'/'+st:'-')));
    root.append(ws.length?table(['#','振る舞い','状態','対応step','検証コマンド','commit'],ws.map(w=>[w.id,w.title,{text:w.status,cls:'s-'+w.status},w.step||'',w.verify,w.commit||''])):el('p','mut','(なし)'));
    root.append(el('h3','','コミット状況'));
    root.append(f.git&&f.git.length?table(['hash','subject','date'],f.git.map(g=>[g.hash,g.subject,g.date])):el('p','mut','(git 履歴なし)'));
    root.append(el('h3','','更新履歴'));
    root.append(table(['日時','操作','詳細'],s.history.slice(-30).reverse().map(h=>[h.at,h.action,h.detail||''])));
  }
}
async function tick(){try{render(await (await fetch('/api/state',{cache:'no-store'})).json())}catch(e){document.getElementById('root').textContent='取得失敗: '+e.message}}
tick();setInterval(tick,2000);
</script></body></html>`;

function gitLog(root) {
  try {
    const out = execFileSync('git', ['log', '-n', '10', '--pretty=format:%h%x09%s%x09%cI'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [hash, subject, date] = l.split('\t');
        return { hash, subject, date };
      });
  } catch (_) {
    return [];
  }
}

function snapshot(cwd, feature) {
  const ctx = cfg.loadContext(cwd);
  const git = gitLog(ctx.projectRoot);
  const features = cfg
    .allStates(ctx)
    .filter((s) => !feature || s.feature === feature)
    .map((s) => ({ feature: s.feature, state: cfg.readJson(s.statePath), git }));
  return { features };
}

function main() {
  const args = cfg.parseArgs(process.argv.slice(2));
  const target = args._[0];
  let cwd = process.cwd();
  let feature = null;
  if (target) {
    const asDir = path.resolve(cwd, target);
    if (fs.existsSync(asDir) && fs.statSync(asDir).isDirectory()) cwd = asDir;
    else feature = target;
  }
  const port = args.port ? Number(args.port) : 8787;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new cfg.CliError(1, '--port は 1〜65535');

  const server = http.createServer((req, res) => {
    try {
      if (req.url.startsWith('/api/state')) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(snapshot(cwd, feature)));
      } else if (req.url === '/' || req.url.startsWith('/?')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(PAGE);
      } else {
        res.writeHead(404);
        res.end('not found');
      }
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(String(e && e.message ? e.message : e));
    }
  });
  server.on('error', (e) => {
    console.error(`サーバー起動に失敗: ${e.message}`);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => console.log(`devworkflow dashboard: http://127.0.0.1:${port}/  (Ctrl+C で停止)`));
  return 0;
}

cfg.runCli(main);
