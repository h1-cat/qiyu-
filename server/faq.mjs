// 一线知识库检索：把访客的话对上 FAQ，供分析器理解业务背景。
// 233 条、1463 个问法，纯字符匹配，不调模型、不产生 token。
import { readFileSync, existsSync } from 'node:fs';

let items = [];
let loaded = 0;

function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, '');
}

function bigrams(s) {
  const t = normalize(s);
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  if (t.length === 1) set.add(t);
  return set;
}

export function loadFaq(file) {
  items = [];
  loaded = 0;
  try {
    if (!existsSync(file)) return 0;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    for (const it of raw.items || []) {
      const qs = [it.title, ...(it.similar || [])].filter(Boolean);
      const grams = [];
      for (const q of qs) {
        const set = bigrams(q);
        // 太短的问法（少于 4 个字）容易到处误命中，丢掉
        if (set.size >= 3) grams.push({ text: q, set });
      }
      if (!grams.length) continue;
      items.push({ id: it.id, title: it.title, answer: it.answer, strict: !!it.strict, grams });
    }
    loaded = items.length;
    return loaded;
  } catch {
    return 0;
  }
}

// 返回命中的 FAQ，按分数降序。score 是「问法被这段话覆盖了多少」
export function matchFaq(text, { limit = 3, minScore = 0.5 } = {}) {
  if (!loaded || !text) return [];
  const q = bigrams(text);
  if (q.size < 3) return [];
  const out = [];
  for (const it of items) {
    let best = 0;
    let bestText = '';
    for (const g of it.grams) {
      let inter = 0;
      for (const bg of g.set) if (q.has(bg)) inter++;
      const score = inter / g.set.size;
      if (score > best) { best = score; bestText = g.text; }
    }
    if (best >= minScore) {
      out.push({ id: it.id, title: it.title, answer: it.answer, strict: it.strict, score: Math.round(best * 100) / 100, matched: bestText });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit);
}

export function faqReady() {
  return loaded;
}

// 把全部标准问法给模型看，让它按意思判断这段会话属于哪项业务。
// 只给标题不给答案：答案是几百字长文，塞进每次判定会撑爆上下文。
export function faqTitleList() {
  return items.map((it) => it.title);
}

// 模型返回业务名后，按名字反查条目
export function faqByTitle(title) {
  const t = String(title || '').trim();
  if (!t) return null;
  return items.find((it) => it.title === t) || null;
}