/**
 * 文本规范化与数值抽取工具（纯函数，可在浏览器与 Node 中复用）
 */

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 贰: 2, 两: 2, 三: 3, 叁: 3, 四: 4, 肆: 4,
  五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9,
};
const CN_UNITS: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000, 万: 10000 };

/** 中文数字转阿拉伯数字：支持 “三十”“一百二十”“十五”“二〇二六” 等 */
export function chineseToNumber(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (![...s].every((c) => c in CN_DIGITS || c in CN_UNITS || c === '点')) return null;
  // 小数：三点五
  if (s.includes('点')) {
    const [intPart, decPart] = s.split('点');
    const i = chineseToNumber(intPart || '零');
    const d = [...decPart].map((c) => CN_DIGITS[c]).join('');
    if (i === null || !/^\d+$/.test(d)) return null;
    return Number(`${i}.${d}`);
  }
  // 纯数字串：二〇二六
  if ([...s].every((c) => c in CN_DIGITS) && s.length > 1) {
    return Number([...s].map((c) => CN_DIGITS[c]).join(''));
  }
  let total = 0;
  let section = 0;
  let current = 0;
  for (const c of s) {
    if (c in CN_DIGITS) {
      current = CN_DIGITS[c];
    } else {
      const unit = CN_UNITS[c];
      if (unit === 10000) {
        section = (section + current) * unit;
        total += section;
        section = 0;
      } else {
        section += (current || (unit === 10 ? 1 : 0)) * unit;
      }
      current = 0;
    }
  }
  return total + section + current;
}

const NUM = String.raw`(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千壹贰叁肆伍陆柒捌玖拾佰仟点]+)`;

/** 抽取百分比：支持 30% / 30％ / 百分之三十 */
export function extractPercents(text: string): { value: number; index: number; raw: string }[] {
  const out: { value: number; index: number; raw: string }[] = [];
  const re1 = /(\d+(?:\.\d+)?)\s*[%％]/g;
  let m: RegExpExecArray | null;
  while ((m = re1.exec(text))) out.push({ value: Number(m[1]), index: m.index, raw: m[0] });
  const re2 = new RegExp(`百分之${NUM}`, 'g');
  while ((m = re2.exec(text))) {
    const v = chineseToNumber(m[1]);
    if (v !== null) out.push({ value: v, index: m.index, raw: m[0] });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** 抽取“日”违约金比例，统一为百分比数值（如 千分之五 => 0.5，万分之五 => 0.05） */
export function extractDailyRates(text: string): { pct: number; index: number; raw: string }[] {
  const out: { pct: number; index: number; raw: string }[] = [];
  const re = new RegExp(
    `(?:每.{0,4}(?:日|天)|按日|日)(?:按)?.{0,24}?(?:(千分之|万分之|百分之)${NUM}|(\\d+(?:\\.\\d+)?)\\s*[%％‰‱])`,
    'g',
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let pct: number | null = null;
    if (m[1]) {
      const v = chineseToNumber(m[2]);
      if (v !== null) pct = m[1] === '千分之' ? v / 10 : m[1] === '万分之' ? v / 100 : v;
    } else if (m[3]) {
      const sym = m[0].slice(-1);
      const v = Number(m[3]);
      pct = sym === '‰' ? v / 10 : sym === '‱' ? v / 100 : v;
    }
    if (pct !== null) out.push({ pct, index: m.index, raw: m[0] });
  }
  return out;
}

/** 抽取期限，统一换算为指定单位 */
export function extractDurations(text: string): { days: number; hours: number; months: number; index: number; raw: string; unit: string }[] {
  const out: { days: number; hours: number; months: number; index: number; raw: string; unit: string }[] = [];
  const re = new RegExp(`${NUM}\\s*(?:个)?(小时|工作日|自然日|日历日|日|天|周|星期|个月|月|年)`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const v = chineseToNumber(m[1]);
    if (v === null) continue;
    const unit = m[2];
    // 过滤日期表达（2026年12月31日），避免将日期误判为期限
    const prev = text.slice(Math.max(0, m.index - 1), m.index);
    const next = text.slice(m.index + m[0].length, m.index + m[0].length + 4);
    if (unit === '年' && v >= 1900) continue;
    if (unit === '月' && !m[0].includes('个') && (prev === '年' || /^[\d一二三四五六七八九十]+[日号]/.test(next))) continue;
    if ((unit === '日' || unit === '天') && prev === '月') continue;
    let days = v;
    if (unit === '小时') days = v / 24;
    else if (unit === '工作日') days = v * 1.4;
    else if (unit === '周' || unit === '星期') days = v * 7;
    else if (unit === '个月' || unit === '月') days = v * 30;
    else if (unit === '年') days = v * 365;
    const hours = unit === '工作日' ? v * 24 : days * 24;
    const months = unit === '年' ? v * 12 : unit === '个月' || unit === '月' ? v : days / 30;
    out.push({ days, hours, months, index: m.index, raw: m[0], unit });
  }
  return out;
}

/** 抽取金额（元），支持 “人民币 1,280,000 元”“128万元”“壹佰贰拾捌万元” */
export function extractAmounts(text: string): { yuan: number; index: number; raw: string }[] {
  const out: { yuan: number; index: number; raw: string }[] = [];
  const re = /(?:人民币|RMB|￥|¥)?\s*([\d,，]+(?:\.\d+)?)\s*(万|亿)?\s*元/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const base = Number(m[1].replace(/[,，]/g, ''));
    if (!Number.isFinite(base)) continue;
    const mul = m[2] === '万' ? 1e4 : m[2] === '亿' ? 1e8 : 1;
    out.push({ yuan: base * mul, index: m.index, raw: m[0] });
  }
  return out;
}

export function formatYuan(v: number): string {
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿元`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(v % 1e4 === 0 ? 0 : 2)} 万元`;
  return `${v.toFixed(0)} 元`;
}

/** 将正文切分为句子（保留原始偏移） */
export function splitSentences(text: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  const re = /[^。；;！!？?\n]+[。；;！!？?]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const t = m[0].trim();
    if (t.length > 0) out.push({ text: t, start: m.index + (m[0].length - m[0].trimStart().length) });
  }
  return out;
}

export function truncate(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
