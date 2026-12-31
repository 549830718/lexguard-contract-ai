import type { ClauseSegment, PartyRole } from './types';

/** 采购方/需方常见称谓 */
export const BUYER_ALIASES = ['采购方', '买受人', '委托方', '发包方', '需方', '买方', '客户方', '订购方', '用户方', '甲方'];
/** 供应方常见称谓 */
export const SELLER_ALIASES = ['供应商', '供应方', '出卖人', '服务方', '服务商', '受托方', '承包方', '销售方', '供方', '卖方', '乙方'];

const SELLER_HINT = /(供应|供方|卖方|出卖|服务|受托|承包|销售|开发方|许可方|提供方|报价方|厂商)/;
const BUYER_HINT = /(采购|需方|买方|买受|委托|发包|客户|用户|订购|使用方|被许可)/;

export interface PartyMap {
  buyerAliases: string[];
  sellerAliases: string[];
  label: string;
  swapped: boolean;
}

/**
 * 自动识别主体角色：默认 甲方=采购方、乙方=供应方；
 * 若文首出现 “甲方（供应商）/甲方（服务方）/甲方（许可方）” 等标注则自动对调。
 */
export function detectPartyMap(text: string): PartyMap {
  const head = text.slice(0, 1500);
  let swapped = false;
  const jia = head.match(/甲方\s*[（(]\s*([^）)\n]{1,12})\s*[)）]/);
  const yi = head.match(/乙方\s*[（(]\s*([^）)\n]{1,12})\s*[)）]/);
  if (jia && SELLER_HINT.test(jia[1]) && !BUYER_HINT.test(jia[1])) swapped = true;
  else if (yi && BUYER_HINT.test(yi[1]) && !SELLER_HINT.test(yi[1])) swapped = true;

  const buyerAliases = BUYER_ALIASES.filter((a) => a !== '甲方');
  const sellerAliases = SELLER_ALIASES.filter((a) => a !== '乙方');
  if (swapped) {
    buyerAliases.push('乙方');
    sellerAliases.push('甲方');
  } else {
    buyerAliases.push('甲方');
    sellerAliases.push('乙方');
  }
  const label = swapped ? '乙方 = 采购/需方，甲方 = 供应/服务方（依据文首主体标注自动对调）' : '甲方 = 采购/需方，乙方 = 供应/服务方';
  return { buyerAliases, sellerAliases, label, swapped };
}

export function aliasGroup(aliases: string[]): string {
  return `(?:${[...aliases].sort((a, b) => b.length - a.length).join('|')})`;
}

/** 将规则正则中的 {BUYER}/{SELLER}/{PARTY} 占位符展开为当前文档的主体别名 */
export function expandPattern(pattern: string, map: PartyMap): string {
  return pattern
    .replace(/\{BUYER\}/g, aliasGroup(map.buyerAliases))
    .replace(/\{SELLER\}/g, aliasGroup(map.sellerAliases))
    .replace(/\{PARTY\}/g, aliasGroup([...map.buyerAliases, ...map.sellerAliases, '双方', '任何一方', '一方', '对方']));
}

/** 判定匹配位置所在句的义务主体（取匹配点之前最近的主体称谓，找不到再向后找） */
export function detectObligor(sentence: string, matchIndex: number, map: PartyMap): PartyRole | null {
  const re = new RegExp(aliasGroup([...map.buyerAliases, ...map.sellerAliases]), 'g');
  let last: { role: PartyRole; idx: number } | null = null;
  let firstAfter: { role: PartyRole; idx: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sentence))) {
    const role: PartyRole = map.buyerAliases.includes(m[0]) ? 'buyer' : 'seller';
    if (m.index <= matchIndex) last = { role, idx: m.index };
    else if (!firstAfter) firstAfter = { role, idx: m.index };
  }
  return last?.role ?? firstAfter?.role ?? null;
}

// ---------------------------------------------------------------------------
// 条款切分
// ---------------------------------------------------------------------------

const CN_NUM = '[一二三四五六七八九十百零〇两]+';
const HEADING_PATTERNS: { re: RegExp; level: number }[] = [
  { re: new RegExp(`^(第\\s*(?:${CN_NUM}|\\d+)\\s*[条章节部分])\\s*[:：、.．]?\\s*(.*)$`), level: 1 },
  { re: new RegExp(`^(${CN_NUM})\\s*[、.．]\\s*(.*)$`), level: 1 },
  { re: /^(\d{1,2}(?:[.．]\d{1,2}){1,3})\s*[、.．:：]?\s*(.*)$/, level: 2 },
  { re: /^(\d{1,2})\s*[、.．](?!\d)\s*(.*)$/, level: 1 },
];

function matchHeading(line: string): { num: string; rest: string; level: number } | null {
  for (const { re, level } of HEADING_PATTERNS) {
    const m = line.match(re);
    if (m) return { num: m[1].replace(/\s+/g, ''), rest: (m[2] || '').trim(), level };
  }
  return null;
}

function shortTitle(rest: string): string {
  const t = rest.split(/[。；;，,：:]/)[0].trim();
  return t.length <= 18 ? t : `${t.slice(0, 16)}…`;
}

/**
 * 将合同切分为条款段：优先识别 “第X条 / 一、 / 1. / 1.1” 编号体系；
 * 若编号不足，退化为按段落切分；若仍为单块长文本，按句群切分，保证异常排版下的定位能力。
 */
export function segmentClauses(text: string): ClauseSegment[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const blocks: { num: string; title: string; lines: string[] }[] = [];
  let parentTitle = '';
  let headingCount = 0;
  let preamble: string[] = [];

  for (const line of lines) {
    const h = matchHeading(line);
    if (h) {
      headingCount++;
      const title = h.rest && h.rest.length <= 20 && !/[。；;]/.test(h.rest) ? h.rest : '';
      if (h.level === 1) parentTitle = title || shortTitle(h.rest);
      blocks.push({ num: h.num, title: title || parentTitle || shortTitle(h.rest), lines: [line] });
    } else if (blocks.length) {
      blocks[blocks.length - 1].lines.push(line);
    } else {
      preamble.push(line);
    }
  }

  let segs: { num: string; title: string; text: string }[] = [];
  if (headingCount >= 2) {
    if (preamble.length) segs.push({ num: '首部', title: '合同首部 / 主体信息', text: preamble.join('\n') });
    segs.push(...blocks.map((b) => ({ num: b.num, title: b.title || '条款', text: b.lines.join('\n') })));
  } else {
    // 退化：按段落（行）切分
    const paras = lines.length > 1 ? lines : [];
    if (paras.length >= 3) {
      segs = paras.map((p, i) => ({ num: `段${i + 1}`, title: shortTitle(p), text: p }));
    } else {
      // 再退化：长文本按句群切分（约 160 字一段）
      const all = lines.join(' ');
      const sentences = all.split(/(?<=[。；;！!？?])/);
      let buf = '';
      let idx = 1;
      for (const s of sentences) {
        buf += s;
        if (buf.length >= 160) {
          segs.push({ num: `段${idx}`, title: shortTitle(buf), text: buf.trim() });
          idx++;
          buf = '';
        }
      }
      if (buf.trim()) segs.push({ num: `段${idx}`, title: shortTitle(buf), text: buf.trim() });
    }
  }

  return segs
    .filter((s) => s.text.trim().length > 0)
    .map((s, i) => ({
      id: `c${i + 1}`,
      index: i,
      clauseNumber: s.num,
      heading: s.title,
      rawText: s.text,
      cleanText: s.text.replace(/[ \t\u3000]+/g, ' ').trim(),
      riskIds: [],
    }));
}
