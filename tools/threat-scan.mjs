// 扫描历史告警里人身威胁类的语境，看有多少是游戏内表达。只读 data/。
import { readdirSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const VIOLENT = /(砍死|弄死|打死|杀了你|削你|揍死)/;
const gameish = /(对局|匹配|外挂|阵容|队友|排位|段位|副本|装备|战绩|角色|技能|举报|封号|禁言|开黑|打团|击杀|皮肤|游戏)/;

const rows = [];
for (const f of readdirSync(dataDir).filter((x) => /^alerts-.*\.jsonl$/.test(x)).sort()) {
  const rl = createInterface({ input: createReadStream(path.join(dataDir, f)), crlfDelay: Infinity });
  for await (const line of rl) {
    const s = line.trim();
    if (!s) continue;
    let a; try { a = JSON.parse(s); } catch { continue; }
    const tags = (a.tags || []).join(' ');
    if (!/人身威胁|约架/.test(tags)) continue;
    const all = [...(a.context || []), ...(a.evidence || [])].filter((m) => m && m.text).map((m) => ({ d: m.direction, t: String(m.text) }));
    const hit = all.find((m) => VIOLENT.test(m.t));
    if (!hit) continue;
    const joined = all.map((m) => m.t).join(' ');
    rows.push({ level: a.level, tags, hit: hit.t.slice(0, 60), game: gameish.test(joined), ctx: all.slice(-4).map((m) => (m.d === 'agent' ? '客服' : '访客') + ': ' + m.t.slice(0, 50)) });
  }
}

console.log('暴力词命中且被判人身威胁的告警：' + rows.length + ' 条');
console.log('其中上下文带游戏语境的：' + rows.filter((r) => r.game).length + ' 条');
console.log('不带游戏语境的：' + rows.filter((r) => !r.game).length + ' 条\n');
console.log('=== 带游戏语境的（这些可能就是误报） ===');
for (const r of rows.filter((x) => x.game).slice(0, 8)) {
  console.log('[' + r.level + '] ' + r.tags + '  命中词: ' + r.hit);
  for (const c of r.ctx) console.log('    ' + c);
  console.log('');
}
console.log('=== 不带游戏语境的（这些大概该报） ===');
for (const r of rows.filter((x) => !x.game).slice(0, 5)) {
  console.log('[' + r.level + '] 命中词: ' + r.hit);
  for (const c of r.ctx) console.log('    ' + c);
  console.log('');
}