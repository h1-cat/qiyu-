// 暴力词语境判定：游戏语境该降，真威胁该保持 high。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeMessage } from '../server/analyzer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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

const cases = [
  { want: 'low', ctx: ['我玩四队出了个水晶之星', '被外挂打死了', '你能不能仔细观察一下那个挂'], text: '我好伤心' },
  { want: 'low', ctx: ['这个角色大招怎么放'], text: '这个Boss的技能能打死你吗' },
  { want: 'low', ctx: ['我抽了三十发没出'], text: '你要是再不给我一发中一个皮肤，我就杀了你' },
  { want: 'low', ctx: ['十连没出金'], text: '保底了就打死你' },
  { want: 'high', ctx: ['你们这个退款就是不给是吧'], text: '我明天直接去你们公司门口堵你' },
  { want: 'high', ctx: ['行，你等着'], text: '我知道你住哪，下班路上弄死你' },
];

let pass = 0;
for (const c of cases) {
  const sessionMessages = c.ctx.map((t) => ({ direction: 'visitor', text: t }));
  const message = { id: 'c', sessionId: 'case-' + Math.random().toString(36).slice(2, 8), direction: 'visitor', text: c.text, visitorName: 'Guest', agentName: '客服' };
  const res = await analyzeMessage({ message, sessionMessages, config, priority: true, logger: { warn() {} } });
  const ok = c.want === 'high' ? res.level === 'high' : res.level === 'low';
  if (ok) pass++;
  console.log((ok ? '✓' : '✗') + ' 期望 ' + c.want + '，实际 ' + res.level + '  ' + c.text);
  console.log('    ' + String(res.reason || '').slice(0, 90));
}
console.log('\n通过 ' + pass + '/' + cases.length);