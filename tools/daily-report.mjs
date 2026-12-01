// 某一天机器人处理了多少数据。只读 data/ 下的 jsonl，不碰线上。
// 用法：node tools/daily-report.mjs 2026-11-20
//       node tools/daily-report.mjs --last 7
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');

function loadDay(day) {
  const out = { messages: [], alerts: [] };
  const pairs = [['messages', 'messages-' + day + '.jsonl'], ['alerts', 'alerts-' + day + '.jsonl']];
  for (const pair of pairs) {
    const p = path.join(dataDir, pair[1]);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { out[pair[0]].push(JSON.parse(line)); } catch {}
    }
  }
  return out;
}

const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) + '%' : '-');
function topEntries(map, n) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n || 8);
}
function pad(s, n) {
  s = String(s);
  return s + '　'.repeat(Math.max(0, n - s.length));
}

function report(day) {
  const { messages, alerts } = loadDay(day);
  if (!messages.length && !alerts.length) return null;

  const seenMsg = new Set();
  const uniqMessages = messages.filter((m) => {
    if (m.id && seenMsg.has(m.id)) return false;
    if (m.id) seenMsg.add(m.id);
    return true;
  });
  const seenAlert = new Set();
  const uniqAlerts = alerts.filter((a) => {
    if (a.id && seenAlert.has(a.id)) return false;
    if (a.id) seenAlert.add(a.id);
    return true;
  });

  const sessions = new Set();
  const visitors = new Set();
  const agents = new Set();
  const groups = new Map();
  let visitorMsgs = 0;
  let agentMsgs = 0;
  let negative = 0;
  const byHour = new Map();
  for (const m of uniqMessages) {
    if (m.sessionId) sessions.add(String(m.sessionId));
    if (m.visitorName) visitors.add(m.visitorName);
    if (m.agentName && m.direction === 'agent') agents.add(m.agentName);
    const g = m.groupName || '';
    if (g) groups.set(g, (groups.get(g) || 0) + 1);
    if (m.direction === 'agent') agentMsgs += 1; else visitorMsgs += 1;
    if (m.sentiment === 'negative') negative += 1;
    const h = new Date(m.ts || 0).getHours();
    byHour.set(h, (byHour.get(h) || 0) + 1);
  }

  const alertedSessions = new Set();
  const alertGroups = new Map();
  const alertTags = new Map();
  const byLevel = new Map();
  const byNotify = new Map();
  const bySource = new Map();
  let withFaq = 0;
  let scoreSum = 0;
  for (const a of uniqAlerts) {
    if (a.sessionId) alertedSessions.add(String(a.sessionId));
    const g = a.groupName || '未分组';
    alertGroups.set(g, (alertGroups.get(g) || 0) + 1);
    const lv = a.level || '?';
    byLevel.set(lv, (byLevel.get(lv) || 0) + 1);
    const nt = a.notify || '未标记';
    byNotify.set(nt, (byNotify.get(nt) || 0) + 1);
    const sc = a.source || '?';
    bySource.set(sc, (bySource.get(sc) || 0) + 1);
    scoreSum += Number(a.score) || 0;
    if (Array.isArray(a.faq) && a.faq.length) withFaq += 1;
    for (const t of a.tags || []) alertTags.set(t, (alertTags.get(t) || 0) + 1);
  }

  // 消息文件里没有 groupName 字段，组别统计只能从告警侧算
  let minTs = Infinity;
  let maxTs = 0;
  for (const m of uniqMessages) {
    const t = Number(m.ts) || 0;
    if (t > 0 && t < minTs) minTs = t;
    if (t > maxTs) maxTs = t;
  }
  let span = '无有效时间戳';
  if (Number.isFinite(minTs) && maxTs > 0) {
    const fmt = (t) => new Date(t).toString().slice(16, 24);
    const hours = ((maxTs - minTs) / 3600000).toFixed(1);
    span = fmt(minTs) + ' ~ ' + fmt(maxTs) + '，共 ' + hours + ' 小时';
    if (Number(hours) < 20) span += '（不足一整天，样本不完整）';
  }

  const out = [];
  out.push('日期：' + day);
  out.push('');
  out.push('【接到多少】');
  out.push('  消息 ' + uniqMessages.length + ' 条，来自 ' + sessions.size + ' 个会话');
  out.push('  访客 ' + visitorMsgs + ' 条，客服 ' + agentMsgs + ' 条');
  out.push('  涉及访客 ' + visitors.size + ' 个、客服 ' + agents.size + ' 位');
  out.push('  时间跨度 ' + span);
  out.push('  负面情绪消息 ' + negative + ' 条（' + pct(negative, uniqMessages.length) + '）');
  out.push('');
  out.push('【报了多少】');
  out.push('  告警 ' + uniqAlerts.length + ' 条，覆盖 ' + alertedSessions.size + ' 个会话（占当天会话 ' + pct(alertedSessions.size, sessions.size) + '）');
  out.push('  等级：' + [...byLevel.entries()].map((e) => e[0] + ' ' + e[1]).join('　') + '　平均分 ' + (uniqAlerts.length ? Math.round(scoreSum / uniqAlerts.length) : '-'));
  out.push('  判定来源：' + [...bySource.entries()].map((e) => e[0] + ' ' + e[1]).join('　'));
  out.push('  推送状态：' + [...byNotify.entries()].map((e) => e[0] + ' ' + e[1]).join('　'));
  out.push('  知识库命中 ' + withFaq + ' 条（' + pct(withFaq, uniqAlerts.length) + '）');
  out.push('');
  out.push('【按客服组】');
  for (const e of topEntries(alertGroups)) out.push('    ' + pad(e[0], 24) + e[1] + ' 条');
  out.push('');
  out.push('【命中最多的规则】');
  for (const e of topEntries(alertTags, 10)) out.push('    ' + pad(e[0], 20) + e[1] + ' 次');
  out.push('');
  out.push('【信噪比】');
  out.push('  平均每 ' + (uniqAlerts.length ? Math.round(uniqMessages.length / uniqAlerts.length) : '-') + ' 条消息产生 1 条告警');
  out.push('  平均每 ' + (uniqAlerts.length ? (sessions.size / uniqAlerts.length).toFixed(1) : '-') + ' 个会话产生 1 条告警');
  out.push('');
  out.push('【消息量按小时】');
  const hours = [...byHour.entries()].sort((a, b) => a[0] - b[0]);
  let maxH = 1;
  for (const e of hours) if (e[1] > maxH) maxH = e[1];
  for (const e of hours) {
    const bar = '#'.repeat(Math.max(1, Math.round((e[1] / maxH) * 36)));
    out.push('    ' + String(e[0]).padStart(2, '0') + ':00  ' + pad(bar, 37) + e[1]);
  }
  return out.join('\n');
}

const arg = process.argv[2];
if (arg === '--last') {
  const n = Number(process.argv[3] || 7);
  const days = readdirSync(dataDir)
    .filter((f) => /^messages-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
    .map((f) => f.slice(9, 19))
    .sort()
    .slice(-n);
  for (const d of days) {
    const r = report(d);
    if (r) console.log(r + '\n' + '─'.repeat(60) + '\n');
  }
} else {
  const day = arg || new Date().toISOString().slice(0, 10);
  const r = report(day);
  if (!r) {
    console.error(day + ' 没有数据（data/ 下找不到当天的 messages 或 alerts 文件）');
    process.exit(1);
  }
  console.log(r);
}