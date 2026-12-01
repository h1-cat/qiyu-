// 单条会话重现：喂一段真实对话，看最终等级和判定来源。
// 用法：node tools/faq-case.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeMessage } from '../server/analyzer.mjs';
import { analyzeWithRules } from '../server/rules.mjs';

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

// 2026-11-27 22:47 超自然交易平台客服组那张中危卡片，按原文还原
const sessionMessages = [
  { direction: 'visitor', text: '我账号登不上去了' },
  { direction: 'agent', text: '理解您着急，这边帮您看下。麻烦先提供一下账号注册时间精确到年月日，以及本人实名信息。' },
  { direction: 'visitor', text: '2023年5月注册的' },
  { direction: 'agent', text: '好的。请您按账号找回异常申诉提交，需要的材料里包含实名信息。' },
  { direction: 'visitor', text: '还是身份证' },
];
const message = {
  id: 'case-1',
  sessionId: '15644481034',
  direction: 'agent',
  text: '理解您着急。密码重设好了、又没能直接登上去的话，麻烦把登录页面上显示的那句提示原文发我一句。是提示密码不对、验证码失效，还是又跳回要身份证？我按提示帮您看下一步怎么走。',
  visitorName: 'Guest697159',
  agentName: '米紫星',
};

const ruleBase = analyzeWithRules({ message, sessionMessages, negativeCount: 0 });
console.log('规则初判：' + ruleBase.level + '  命中：' + (ruleBase.tags || []).join('、'));

const res = await analyzeMessage({ message, sessionMessages, config, priority: true, logger: { warn: (m) => console.log('[warn] ' + m) } });
console.log('最终等级：' + res.level + '  （来源 ' + res.source + '）');
console.log('标签：' + (res.tags || []).join('、'));
console.log('理由：' + res.reason);
console.log('建议：' + res.suggestion);
console.log('');
console.log(res.level === 'low' ? '结论：这条不再推送（low 低于告警门槛 medium）' : '结论：仍然会推送 ' + res.level);