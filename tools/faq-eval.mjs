// 回放历史告警，看知识库能不能覆盖这些会话。只读 data/ 下的 jsonl，不碰线上。
// 用法：node tools/faq-eval.mjs [目录] [阈值]
import { readdirSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFaq, matchFaq } from '../server/faq.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.argv[2] || path.join(root, 'data');
const minScore = Number(process.argv[3] || 0.5);
// 第 4 个参数：只看哪些客服组（知识库是按游戏/业务线分的，不能串）
const groupFilter = process.argv[4] ? new RegExp(process.argv[4]) : null;

const n = loadFaq(path.join(dataDir, 'faq.json'));
if (!n) {
  console.error('faq.json 没加载到，先跑 python tools/import-faq.py');
  process.exit(1);
}
console.log(`知识库 ${n} 条，阈值 ${minScore}\n`);

const files = readdirSync(dataDir).filter((f) => /^alerts-.*\.jsonl$/.test(f)).sort();
const stat = { total: 0, hit: 0, byLevel: {}, byLevelHit: {}, byTag: {}, byTagHit: {} };
const samples = [];

function collectText(alert) {
  const parts = [];
  for (const m of alert.context || []) {
    if (m && m.direction === 'visitor' && m.text) parts.push(String(m.text));
  }
  for (const m of alert.evidence || []) {
    if (m && m.direction === 'visitor' && m.text) parts.push(String(m.text));
  }
  return parts.slice(-12).join(' ');
}

for (const f of files) {
  const rl = createInterface({ input: createReadStream(path.join(dataDir, f)), crlfDelay: Infinity });
  for await (const line of rl) {
    const s = line.trim();
    if (!s) continue;
    let a;
    try { a = JSON.parse(s); } catch { continue; }
    if (!a || !a.level) continue;
    if (groupFilter && !groupFilter.test(String(a.groupName || ''))) continue;
    stat.total++;
    stat.byLevel[a.level] = (stat.byLevel[a.level] || 0) + 1;
    for (const t of a.tags || []) stat.byTag[t] = (stat.byTag[t] || 0) + 1;
    const text = collectText(a);
    const hits = matchFaq(text, { limit: 2, minScore });
    if (!hits.length) continue;
    stat.hit++;
    stat.byLevelHit[a.level] = (stat.byLevelHit[a.level] || 0) + 1;
    for (const t of a.tags || []) stat.byTagHit[t] = (stat.byTagHit[t] || 0) + 1;
    if (samples.length < 400) {
      samples.push({
        file: f, level: a.level, tags: (a.tags || []).join('/'),
        reason: String(a.reason || '').slice(0, 60),
        faq: hits.map((h) => `${h.title}(${h.score})`).join(' | '),
      });
    }
  }
}

const pct = (a, b) => b ? `${((a / b) * 100).toFixed(1)}%` : '-';
console.log(`${groupFilter ? '组过滤：' + groupFilter.source + '  ' : ''}告警总数 ${stat.total}，命中知识库 ${stat.hit}（${pct(stat.hit, stat.total)}）\n`);

console.log('按等级：');
for (const [k, v] of Object.entries(stat.byLevel)) {
  console.log(`  ${k.padEnd(7)} ${String(v).padStart(4)} 条，命中 ${String(stat.byLevelHit[k] || 0).padStart(4)}（${pct(stat.byLevelHit[k] || 0, v)}）`);
}

console.log('\n按标签（命中率高的规则最可能被知识库降级）：');
const rows = Object.entries(stat.byTag)
  .map(([k, v]) => ({ tag: k, total: v, hit: stat.byTagHit[k] || 0, rate: v ? (stat.byTagHit[k] || 0) / v : 0 }))
  .filter((r) => r.total >= 5)
  .sort((a, b) => b.rate - a.rate || b.total - a.total);
for (const r of rows) {
  console.log(`  ${r.tag.padEnd(16)} ${String(r.total).padStart(4)} 条  命中 ${String(r.hit).padStart(4)}  ${(r.rate * 100).toFixed(0)}%`);
}

console.log('\n命中样例（前 15 条，看挑得准不准）：');
for (const s of samples.slice(0, 15)) {
  console.log(`  [${s.level}] ${s.tags}`);
  console.log(`    理由: ${s.reason}`);
  console.log(`    知识库: ${s.faq}`);
}