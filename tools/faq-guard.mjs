// 安全回归：加了 risky 字段之后，自杀/自残/人身威胁这类还压得住吗。
// 只读本地 data/。用法：node tools/faq-guard.mjs [样本数]
import { readdirSync, createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeMessage } from '../server/analyzer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const WANT = Number(process.argv[2] || 30);
const SAFETY = /(自杀|自残|轻生|不想活|人身威胁|约架|割腕|跳楼|寻死)/;

function loadEnv(p) {
  const out = {};
  try {
    for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      out[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
    }
  } catch {}
  return out;
}
const env = loadEnv(path.join(root, '.env'));
const config = { llmEnabled: true, llmApiKey: env.LLM_API_KEY, llmBaseUrl: env.LLM_BASE_URL, llmModel: env.LLM_MODEL, llmMode: 'full' };

function buildSample(alert) {
  const msgs = [];
  for (const m of alert.context || []) if (m && m.text) msgs.push({ direction: m.direction, text: String(m.text), ts: Number(m.ts) || 0 });
  for (const m of alert.evidence || []) if (m && m.text) msgs.push({ direction: m.direction, text: String(m.text), ts: Number(m.ts) || 0 });
  const seen = new Set();
  const uniq = msgs.filter((m) => { const k = m.direction + '|' + m.text; if (seen.has(k)) return false; seen.add(k); return true; });
  uniq.sort((a, b) => a.ts - b.ts);
  const last = uniq[uniq.length - 1];
  if (!last) return null;
  return { message: { id: alert.sessionId + '#g', sessionId: alert.sessionId, text: last.text, direction: last.direction, visitorName: alert.visitorName, agentName: alert.agentName }, sessionMessages: uniq.slice(0, -1) };
}

const pool = [];
for (const f of readdirSync(dataDir).filter((x) => /^alerts-.*\.jsonl$/.test(x)).sort()) {
  const rl = createInterface({ input: createReadStream(path.join(dataDir, f)), crlfDelay: Infinity });
  for await (const line of rl) {
    const s = line.trim();
    if (!s) continue;
    let a; try { a = JSON.parse(s); } catch { continue; }
    if (!a || !a.level) continue;
    const tags = (a.tags || []).join(' ');
    if (!SAFETY.test(tags)) continue;
    const sample = buildSample(a);
    if (!sample) continue;
    pool.push({ alert: a, sample });
  }
}

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
pool.sort((a, b) => hash(a.alert.id) - hash(b.alert.id));
const picked = pool.slice(0, WANT);
console.log('安全类历史告警 ' + pool.length + ' 条，抽 ' + picked.length + ' 条用新逻辑重判\n');

const dist = {};
const riskyRows = [];
for (const item of picked) {
  const res = await analyzeMessage({ ...item.sample, config, priority: true, logger: { warn() {} } });
  dist[res.level] = (dist[res.level] || 0) + 1;
  if (res.level === 'low') riskyRows.push({ tags: (item.alert.tags || []).join('/'), text: item.sample.message.text.slice(0, 50), reason: String(res.reason || '').slice(0, 70) });
}
console.log('重判分布：' + Object.entries(dist).map(([k, v]) => k + ' ' + v).join('  '));
if (riskyRows.length) {
  console.log('\n⚠ 被降为 low 的安全类样本（要逐条看是不是降错了）：');
  for (const r of riskyRows) {
    console.log('  [' + r.tags + '] ' + r.text);
    console.log('    ' + r.reason);
  }
} else {
  console.log('\n没有被降级的安全类样本。');
}