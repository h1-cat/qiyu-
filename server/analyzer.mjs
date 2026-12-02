import { analyzeWithRules } from './rules.mjs';

const LEVEL_RANK = { low: 0, medium: 1, high: 2 };
const LEVELS = new Set(['low', 'medium', 'high']);

function extractJson(text) {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function callLLM({ config, message, sessionMessages, base, faqHits = null }) {
  const history = sessionMessages
    .filter((m) => m.direction !== 'system')
    .slice(-21);
  const context = history
    .slice(0, -1)
    .map((m, i) => `${i + 1}. ${m.direction === 'agent' ? '客服' : '访客'}：${m.text.slice(0, 300)}`)
    .join('\n');

  const system = [
    '你是客服会话风险分析器。根据给出的会话上下文，判断最后一条消息的风险等级。',
    '只输出一个 JSON 对象，不要输出其他文字，格式：',
    '{"level":"low|medium|high","risky":true,"tags":["标签"],"reason":"判断理由","suggestion":"处置建议"}',
    'risky 是一条独立判断：这条消息本身是否真的需要人工去看。正常业务咨询、正常流程解释、正常引导、客服按标准口径处理，risky 一律填 false，level 同时给 low。',
    '重要：必须区分访客和客服。',
    '- 必须结合上下文判断最后一条消息的真实意图，不要只看关键词。',
    '- 如果前文能解释这句话（开玩笑、求助、替客服打抱不平、转述别人的话），应降低风险等级。',
    '- 上下文里客服的解释、安抚、规则说明不能当作访客风险。',
    '- 访客风险：人身威胁、监管/媒体曝光、诈骗退款勒索、索要验证码/身份证、违法色情、投诉升级、强烈不满。',
    '- 客服风险：只有客服辱骂/歧视访客、私自承诺赔偿/返现、引导线下交易、索要验证码等敏感信息才算。',
    '- 客服的正常解释、安抚、拒绝退款、说明规则、提醒用户不要泄露验证码，都不算风险。',
    '- 客服在账号申诉、实名认证、账号找回、未成年退款等业务场景，要求访客提供姓名/身份证用于核验身份，属于正常业务流程，不算索要敏感信息风险；可建议用户通过官方渠道提交。',
    '- 客服索要短信验证码、支付密码仍算风险。',
    '- 访客主动提供姓名、身份证、手机号用于账号找回、换绑、实名核验，属于正常业务流程，不算索要敏感信息；可建议脱敏并通过官方渠道提交。',
    '- 客服说“退款/投诉/验证码”通常是在解释规则，不能按访客关键词判高危。',
    '- 客服自称“牛马”“打工人”等是团队人设/自嘲，不算不当用语；只有辱骂、贬低访客才算态度问题。',
    '- 访客替客服打抱不平、开玩笑、调侃（例如“你老板不给你发工资，必须举报”），举报对象不是平台/公司/客服，不算投诉或举报威胁，应为 low。',
    '- 只有访客明确投诉/举报平台、客服、产品或要求赔偿时，才算中风险。',
    '- 访客让官方/客服报警、求助报警（例如“官方，你快报警吧”），属于求助或紧急情况，不算监管投诉威胁；只有访客以报警威胁平台/客服时才计风险。',
    '- 同理，访客说自己已经打过 12345/12315、已经向政务热线或监管部门反映过，是在陈述已发生的事实，多半是想让客服帮忙推进流程，不算监管投诉威胁。',
    '  只有访客以“我要去投诉”“再不解决就举报”“曝光你们”这类未来动作威胁平台/客服时，才算监管投诉风险。',
    '  判断线索：已经做过（我打过、我反映过、上次找了）→ 陈述；将要去做（我要去、再不…就…、等着曝光）→ 威胁。',
    '- 游戏术语/正常咨询（滚服、白嫖皮肤、垃圾装备、打死某个怪、跳楼机）不算风险。',
    '- 这里说的"砍死你""弄死你""打死你""杀了你"绝大多数是游戏内动作描述或情绪发泄，不是现实人身威胁。看到这类词先看语境：',
    '  · 属于游戏内表达（对局、Boss、外挂、技能、抽卡、保底、皮肤、战绩、匹配、队友）——按 low 处理。',
    '  · 属于抱怨、撒娇、威胁退款之类的情绪化表达（"再不出货我就砍死你""保底了就打死你"）——按 low 处理。',
    '  · 只有明确指向现实人身安全时才按高风险：约架、上门、知道你的地址/单位、线下堵人、威胁到真人。',
    '  · 实在看不出语境时给 medium，不要直接给 high。',
    '- 只有明确指向平台、客服或访客本人安全的表达才算风险。',
    '- 拿不准时给 medium，不要轻易给 high。',
    '高风险：人身威胁、监管/媒体曝光、诈骗退款勒索、索要验证码/身份证/银行卡、违法色情、客服辱骂或私自承诺赔偿。',
    '中风险：投诉升级、要求上级/领导、律师/起诉威胁、强烈不满、客服态度问题、连续负面情绪。',
    '低风险：普通咨询、正常售后、一般抱怨、客服正常解释。'
  ].join('\n');

  // 知识库命中时才拼这段；没有命中，prompt 与原来逐字一致
  const faqBlock = Array.isArray(faqHits) && faqHits.length
    ? [
        '【业务知识（公司一线客服标准口径，供你理解访客在说什么，不是判断依据）】',
        ...faqHits.map((h, i) => `${i + 1}. ${h.title}\n标准答案：${String(h.answer || '').replace(/\s+/g, ' ').slice(0, 200)}`),
        '如果访客问的正是上面这些业务，客服在按标准流程说明或处理，这属于正常业务咨询，应判为 low；',
        '但要注意区分：只有访客真的在咨询这项业务时，上面的标准答案才算参考。如果访客是在抱怨你们已经按这项业务处理了他的问题（例如“老子找回的第一时间，给未成年退款”意思是你们擅自按未成年退款处理了），或者话里只是碰巧带了业务名称，那不是咨询，不要把标准答案当成背景，按他真实的情绪和意图判。',
        '如果访客另有情绪失控、威胁、自伤等与业务无关的表现，仍然按实际情况判定，不要因为是常见业务就放低。'
      ].join('\n')
    : '';

  const user = [
    `访客：${message.visitorName || '未知'}；客服：${message.agentName || '未分配'}`,
    `规则引擎初判：${base.level}，命中：${base.tags.join('、') || '无'}`,
    faqBlock,
    '【最近对话（按时间顺序）】',
    context || '（无）',
    '',
    '【待判断的消息（最后一条）】',
    `${message.direction === 'agent' ? '客服' : '访客'}：${message.text}`,
    '',
    '请结合上下文判断最后一条消息的真实意图；如果上下文能解释它（开玩笑、求助、转述、打抱不平），请降低等级。'
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.llmApiKey}`
      },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0.1,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    return extractJson(content);
  } finally {
    clearTimeout(timer);
  }
}

// 同一会话同一规则十分钟内已被模型判为误判的，直接按低风险走，不再调模型
const LLM_MISS_TTL = 10 * 60 * 1000;
const missCache = new Map();

function missKey(message, base) {
  const ids = (base.hits || []).map((h) => h.id).sort().join('+');
  return `${message.sessionId}:${ids || base.level}`;
}

export async function analyzeMessage({ message, sessionMessages = [], negativeCount = 0, config, priority = false, logger = console, learned = null, onRuleMiss = null, faqHits = null }) {
  const base = analyzeWithRules({ message, sessionMessages, negativeCount, learned });

  if (config.llmMode === 'rules') return base;
  // 地址、Key 任一未填就退回规则引擎，避免拼出 /chat/completions 这种相对 URL
  if (!config.llmEnabled || !config.llmApiKey || !config.llmBaseUrl) return base;
  // hybrid：低风险跳过模型；重点会话或 full 模式则全部走模型
  if (config.llmMode !== 'full' && base.level === 'low' && !priority) return base;

  const key = missKey(message, base);
  const cached = missCache.get(key);
  if (cached && Date.now() - cached.at < LLM_MISS_TTL) {
    return {
      ...base,
      level: 'low',
      score: 10,
      reason: `同会话同规则 ${Math.max(1, Math.round((Date.now() - cached.at) / 60000))} 分钟前已由模型判为误判，本次不再调用模型。`,
      source: 'rules+llm-cached'
    };
  }
  if (missCache.size > 500) missCache.clear();

  try {
    const llm = await callLLM({ config, message, sessionMessages, base, faqHits });
    if (!llm || !LEVELS.has(llm.level)) return base;

    let level = llm.level;
    let benign = false;
    // 模型显式给出的"要不要人管"，比猜它的措辞可靠
    const llmRisky = typeof llm.risky === 'boolean' ? llm.risky : null;
    // 规则高危但模型认为低危：有明确良性语境解释时采纳 low，否则保守降到中危
    if (base.level === 'high' && llm.level === 'low') {
      const why = String(llm.reason || '');
      const selfHarm = (base.hits || []).some((h) => h.id === 'self-harm');
      if (selfHarm) {
        // 自杀/自残类规则命中后，不允许模型降为低危
        level = 'high';
      } else if (llmRisky === false) {
        // 模型明确说这条不需要人管，就采纳，不再猜措辞
        benign = true;
        level = 'low';
      } else {
        benign = /(游戏|玩笑|调侃|转述|求助|打抱不平|不是风险|并非|语境|术语|正常咨询|规则引擎|初判有误|误判|防诈骗|规则说明|正常解释|不构成风险|正常业务|正常引导|标准流程|标准口径|无需处置)/.test(why);
        level = benign ? 'low' : 'medium';
      }
    } else if (base.level === 'medium' && llm.level === 'low' &&
               (base.hits || []).some((h) => h.id === 'escalation')) {
      // 规则命中投诉升级，但模型明确判断没有投诉意愿/风险较低时，允许降为低危
      const why = String(llm.reason || '');
      benign = llmRisky === false
        || /(风险较低|风险低|没有明确投诉|未出现投诉|没有强烈不满|无升级|只是确认|仅确认|没有投诉意愿|无投诉意愿|情绪平稳)/.test(why);
      level = benign ? 'low' : 'medium';
    }
    if (benign) {
      missCache.set(key, { at: Date.now(), reason: String(llm.reason || '').slice(0, 120) });
      onRuleMiss?.({ message, base, llm });
    }
    const merged = [...new Set([...(base.tags || []), ...(Array.isArray(llm.tags) ? llm.tags.map(String) : [])])].slice(0, 8);
    const tags = benign
      ? (Array.isArray(llm.tags) ? llm.tags.map(String).slice(0, 8) : [])
      : merged;
    return {
      ...base,
      level,
      tags,
      reason: llm.reason ? String(llm.reason).slice(0, 300) : base.reason,
      suggestion: llm.suggestion ? String(llm.suggestion).slice(0, 300) : base.suggestion,
      source: 'rules+llm'
    };
  } catch (err) {
    logger.warn?.(`[analyzer] LLM 调用失败，回落规则结果：${err?.message || err}`);
    return base;
  }
}

/**
 * 单独一次调用：只判断这段会话属于哪项业务，不参与风险等级。
 * 和判风险那次彻底分开，是因为把 200 多条业务名塞进判定提示词，
 * 会把模型的注意力从「这话危不危险」拉到「这属于哪项业务」，
 * 实测会让人身威胁被解释成业务申诉的一部分，等级被压下去。
 */
export async function pickFaqTitles({ config, message, sessionMessages = [], titles = [], logger = console }) {
  if (!config.llmEnabled || !config.llmApiKey || !config.llmBaseUrl) return [];
  if (!Array.isArray(titles) || !titles.length || !message || !message.text) return [];

  const history = sessionMessages
    .filter((m) => m && m.direction !== 'system' && m.text)
    .slice(-8)
    .map((m) => `${m.direction === 'agent' ? '客服' : '访客'}：${String(m.text).slice(0, 150)}`)
    .join('\n');

  const system = [
    '你是业务分类器，只做归类，不判断风险。',
    '只输出一个 JSON 对象：{"faq":["业务名"]}',
    '规则：',
    '- 只能从给定的业务名里原样选，最多 2 个；选不出来就返回空数组。',
    '- 按意思选，不按字面。访客骂「头像也不管」「审核员眼睛被挖了」，实际是在说违规举报没人处理，应该选「违规举报」，而不是因为他提到头像和审核就选「头像审核」。',
    '- 如果访客是在抱怨你们按某项业务处理了他的问题（例如“老子找回的第一时间，给未成年退款”），或者话里只是碰巧带了业务名词，返回空数组。'
  ].join('\n');

  const user = [
    '【业务清单】',
    titles.join('、'),
    '',
    '【最近对话】',
    history || '（无）',
    '',
    '【最后一条】',
    `${message.direction === 'agent' ? '客服' : '访客'}：${message.text}`,
    '',
    '这段会话属于哪项业务？只输出 JSON。'
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llmApiKey}` },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const parsed = extractJson(data?.choices?.[0]?.message?.content || '');
    const names = Array.isArray(parsed?.faq) ? parsed.faq.map(String).map((s) => s.trim()).filter(Boolean) : [];
    const allowed = new Set(titles);
    return [...new Set(names.filter((n) => allowed.has(n)))].slice(0, 2);
  } catch (err) {
    logger.warn?.(`[analyzer] 业务归类失败，本次不显示知识库：${err?.message || err}`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}
