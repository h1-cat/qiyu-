// A/B：同一批超自然组告警，一次不带知识库判，一次带上命中条目的标准答案判。
// 只读本地 data/，调用本地 .env 里的模型配置。用法：node tools/faq-ab.mjs [样本数]
import { readdirSync, createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFaq, matchFaq } from '../server/faq.mjs';
import { analyzeMessage } from '../server/analyzer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const WANT = Number(process.argv[2] || 40);
const MIN_SCORE = 0.65;
const GROUP = /超自然/;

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
if (!env.LLM_API_KEY || !env.LLM_BASE_URL || !env.LLM_MODEL) {
  console.error('.env 里缺 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL');
  process.exit(1);
}
const config = { llmEnabled: true, llmApiKey: env.LLM_API_KEY, llmBaseUrl: env.LLM_BASE_URL, llmModel: env.LLM_MODEL, llmMode: 'full' };

const n = loadFaq(path.join(dataDir, 'faq.json'));
if (!n) { console.error('faq.json 没加载到'); process.exit(1); }

function buildSample(alert) {
  const msgs = [];
  for (const m of alert.context || []) if (m && m.text) msgs.push({ direction: m.direction, text: String(m.text), ts: Number(m.ts) || 0 });
  for (const m of alert.evidence || []) if (m && m.text) msgs.push({ direction: m.direction, text: String(m.text), ts: Number(m.ts) || 0 });
  const seen = new Set();
  const uniq = msgs.filter((m) => { const k = m.direction + '|' + m.text; if (seen.has(k)) return false; seen.add(k); return true; });
  uniq.sort((a, b) => a.ts - b.ts);
  const last = uniq[uniq.length - 1];
  if (!last) return null;
  const message = { id: alert.sessionId + '#ab', sessionId: alert.sessionId, text: last.text, direction: last.direction, visitorName: alert.visitorName, agentName: alert.agentName };
  return { message, sessionMessages: uniq.slice(0, -1) };
}

const pool = [];
for (const f of readdirSync(dataDir).filter((x) => /^alerts-.*\.jsonl$/.test(x)).sort()) {
  const rl = createInterface({ input: createReadStream(path.join(dataDir, f)), crlfDelay: Infinity });
  for await (const line of rl) {
    const s = line.trim();
    if (!s) continue;
    let a; try { a = JSON.parse(s); } catch { continue; }
    if (!a || !a.level || !GROUP.test(String(a.groupName || ''))) continue;
    const text = [...(a.context || []), ...(a.evidence || [])].filter((m) => m && m.direction === 'visitor').map((m) => String(m.text || '')).slice(-12).join(' ');
    const hits = matchFaq(text, { limit: 2, minScore: MIN_SCORE });
    if (!hits.length) continue;
    const sample = buildSample(a);
    if (!sample) continue;
    pool.push({ alert: a, hits, sample });
  }
}

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
pool.sort((a, b) => hash(a.alert.id) - hash(b.alert.id));
const picked = pool.slice(0, WANT);
console.log('知识库 ' + n + ' 条，超自然组命中样本 ' + pool.length + ' 条，抽 ' + picked.length + ' 条跑 A/B\n');

const rows = [];
const levelCount = { a: {}, b: {} };
let i = 0;
for (const item of picked) {
  i++;
  const sample = item.sample;
  const msgA = sample.message;
  const resA = await analyzeMessage({ message: msgA, sessionMessages: sample.sessionMessages, config, priority: true, logger: { warn() {} } });
  const msgB = { ...msgA, sessionId: msgA.sessionId + '-b' };
  const resB = await analyzeMessage({ message: msgB, sessionMessages: sample.sessionMessages, config, priority: true, faqHits: item.hits, logger: { warn() {} } });
  levelCount.a[resA.level] = (levelCount.a[resA.level] || 0) + 1;
  levelCount.b[resB.level] = (levelCount.b[resB.level] || 0) + 1;
  rows.push({
    id: item.alert.id, a: resA.level, b: resB.level,
    tags: (item.alert.tags || []).join('/'),
    faq: item.hits.map((h) => h.title + '(' + h.score + ')').join(' | '),
    aReason: String(resA.reason || '').slice(0, 70),
    bReason: String(resB.reason || '').slice(0, 70),
  });
  process.stdout.write('  ' + i + '/' + picked.length + ' ' + resA.level + ' -> ' + resB.level + '\n');
}

const fmt = (o) => Object.entries(o).map(([k, v]) => k + ' ' + v).join('  ');
console.log('\nA（无知识库）：' + fmt(levelCount.a));
console.log('B（有知识库）：' + fmt(levelCount.b));

const demoted = rows.filter((r) => r.a !== r.b && (r.b === 'low' || (r.a === 'high' && r.b === 'medium')));
const raised = rows.filter((r) => r.a !== r.b && r.b === 'high');
console.log('\n降级 ' + demoted.length + ' 条，升级 ' + raised.length + ' 条，不变 ' + (rows.length - demoted.length - raised.length) + ' 条\n');

console.log('=== 降级的 ===');
for (const r of demoted) {
  console.log('[' + r.a + ' -> ' + r.b + '] 规则标签 ' + r.tags);
  console.log('   知识库: ' + r.faq);
  console.log('   原判: ' + r.aReason);
  console.log('   新判: ' + r.bReason);
}
console.log('\n=== 升级的（要警惕） ===');
for (const r of raised) console.log('[' + r.a + ' -> ' + r.b + '] ' + r.tags + ' | ' + r.bReason);
console.log('\n=== 没变的 ===');
for (const r of rows.filter((x) => x.a === x.b)) console.log('[' + r.a + '] ' + r.tags + ' | 库:' + r.faq + ' | ' + r.bReason);