import type { DocumentType, DocumentWarning } from './types';

export const MAX_REVIEW_CHARS = 200_000;

export const DOC_TYPE_LABEL: Record<DocumentType, string> = {
  contract: '商务合同',
  quotation: '报价单 / 报价函',
  agreement: '服务 / 合作协议',
  nda: '保密协议 (NDA)',
  general: '通用业务文档',
  non_contract: '疑似非合同文档',
};

export interface NormalizeResult {
  text: string;
  repairs: string[];
  warnings: DocumentWarning[];
  garbledRatio: number;
  ocrNoiseDetected: boolean;
  blocked: boolean;
}

const FULLWIDTH_MAP: Record<string, string> = { '％': '%', '：': '：', '　': ' ' };

/**
 * 文档体检与自动修复：
 * - 去除控制字符 / BOM / 零宽字符
 * - 全角数字字母转半角、统一百分号
 * - OCR 噪声修复（汉字间多余空格、“第 一 条” 断字）
 * - 页眉页脚 / 页码剔除、硬换行断句合并
 * - 乱码比例检测、超长截断
 */
export function normalizeDocumentText(raw: string): NormalizeResult {
  const repairs: string[] = [];
  const warnings: DocumentWarning[] = [];
  let text = raw ?? '';

  if (!text || !text.trim()) {
    warnings.push({ code: 'EMPTY', level: 'error', title: '文档内容为空', detail: '未提取到任何可审阅文字，请检查文件是否为空白文档或加密文件。' });
    return { text: '', repairs, warnings, garbledRatio: 0, ocrNoiseDetected: false, blocked: true };
  }

  // 1. 控制字符、BOM、零宽字符
  const beforeCtl = text.length;
  text = text.replace(/^\uFEFF/, '').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (text.length !== beforeCtl) repairs.push(`清理不可见控制字符 / 零宽字符 ${beforeCtl - text.length} 个`);
  text = text.replace(/\r\n?/g, '\n');

  // 2. 乱码检测（替换符、私有区、典型 GBK→UTF8 错码片段）
  const sample = text.slice(0, 20000);
  const total = sample.replace(/\s/g, '').length || 1;
  const bad = (sample.match(/[\uFFFD\uE000-\uF8FF]|[ÃÂ][\u0080-\u00FF]|â€|锟斤拷|烫烫|屯屯/g) || []).length;
  const garbledRatio = bad / total;
  const cjkOrAscii = (sample.match(/[\u4e00-\u9fa5A-Za-z0-9]/g) || []).length / total;
  if (garbledRatio > 0.3 || cjkOrAscii < 0.25) {
    warnings.push({
      code: 'GARBLED',
      level: 'error',
      title: '检测到严重乱码 / 非文本内容',
      detail: `乱码字符占比约 ${(garbledRatio * 100).toFixed(1)}%，有效文字占比 ${(cjkOrAscii * 100).toFixed(1)}%。可能为编码错误、二进制文件或加密文档，已中止审阅以避免输出错误结论。请另存为 UTF-8 文本 / DOCX 后重试。`,
    });
    return { text, repairs, warnings, garbledRatio, ocrNoiseDetected: false, blocked: true };
  }
  if (garbledRatio > 0.02) {
    text = text.replace(/[\uFFFD\uE000-\uF8FF]|锟斤拷|烫烫|屯屯/g, '');
    repairs.push(`剔除乱码字符（占比 ${(garbledRatio * 100).toFixed(1)}%）`);
    warnings.push({ code: 'PARTIAL_GARBLED', level: 'warning', title: '部分内容存在乱码', detail: '已自动剔除乱码字符，受影响段落的审阅结论请人工复核。' });
  }

  // 3. 全角转半角
  const beforeFw = text;
  text = text.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[％　]/g, (c) => FULLWIDTH_MAP[c] ?? c);
  if (text !== beforeFw) repairs.push('全角数字 / 字母 / 百分号统一为半角');

  // 4. OCR 噪声：汉字之间被插入空格（如 “甲 方 应 于 签 订”）
  const spacedCjk = (text.match(/[\u4e00-\u9fa5] [\u4e00-\u9fa5] [\u4e00-\u9fa5]/g) || []).length;
  let ocrNoiseDetected = false;
  if (spacedCjk >= 5) {
    ocrNoiseDetected = true;
    let prev = '';
    while (prev !== text) {
      prev = text;
      text = text.replace(/([\u4e00-\u9fa5，。；：、（）%\d]) +(?=[\u4e00-\u9fa5，。；：、（）%\d])/g, '$1');
    }
    repairs.push(`OCR 断字修复：合并汉字间异常空格 ${spacedCjk}+ 处`);
  }
  text = text.replace(/第\s+([一二三四五六七八九十百零\d]+)\s+条/g, '第$1条');

  // 5. 页眉页脚 / 页码
  const beforePg = text;
  text = text
    .replace(/^\s*[-—–]*\s*第\s*\d+\s*页\s*[，,/]?\s*(?:共\s*\d+\s*页)?\s*[-—–]*\s*$/gm, '')
    .replace(/^\s*(?:Page\s*)?\d+\s*\/\s*\d+\s*$/gim, '')
    .replace(/^\s*[-—–]\s*\d+\s*[-—–]\s*$/gm, '');
  if (text !== beforePg) repairs.push('剔除页眉页脚与页码行');

  // 6. 硬换行合并：行尾无标点、下一行不是编号开头 → 合并（PDF 复制常见问题）
  const lines = text.split('\n');
  const merged: string[] = [];
  let mergedCount = 0;
  const isHeading = (l: string) =>
    /^(第\s*[一二三四五六七八九十百零\d]+\s*[条章节]|[一二三四五六七八九十]+[、.．]|\d{1,2}([.．]\d{1,2})*[、.．\s]|[（(][一二三四五六七八九十\d]+[)）]|(?:甲方|乙方|丙方|采购方|供应方|报价方|委托方|受托方|统一社会信用代码|合同编号|协议编号|报价单编号|签订地点|报价日期|日期|时间|地点|参会人)[^。]{0,12}[：:])/.test(
      l.trim(),
    );
  const isMetaLine = (l: string) => /^[^。，,；;：:\n]{2,14}[：:]/.test(l.trim());
  for (const line of lines) {
    const t = line.trim();
    const last = merged[merged.length - 1];
    if (
      last !== undefined && last.length >= 22 && t && !isHeading(t) && !isMetaLine(t) && !isMetaLine(last) &&
      !/[。；;：:！!？?）)」』”]$/.test(last) && /[\u4e00-\u9fa5A-Za-z0-9，,、%]$/.test(last) && /^[\u4e00-\u9fa5A-Za-z0-9，,、%]/.test(t)
    ) {
      merged[merged.length - 1] = last + t;
      mergedCount++;
    } else {
      merged.push(t);
    }
  }
  if (mergedCount > 0) repairs.push(`合并 PDF 硬换行断句 ${mergedCount} 处`);
  text = merged.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // 7. 超长截断
  if (text.length > MAX_REVIEW_CHARS) {
    warnings.push({ code: 'TOO_LONG', level: 'warning', title: '文档超长已截断', detail: `正文共 ${text.length.toLocaleString()} 字，超出单次审阅上限 ${MAX_REVIEW_CHARS.toLocaleString()} 字，仅审阅前部内容，建议拆分附件后分别审阅。` });
    text = text.slice(0, MAX_REVIEW_CHARS);
    repairs.push('超长文档截断至 20 万字');
  }

  return { text, repairs, warnings, garbledRatio, ocrNoiseDetected, blocked: false };
}

const CONTRACT_SIGNALS = /(甲方|乙方|买方|卖方|需方|供方|采购方|供应商|双方|本合同|本协议|合同|协议|条款|签订|签署|违约|付款|报价|单价|交付|验收|保密|盖章|法定代表人)/g;

export function detectDocType(text: string, fileName = ''): { type: DocumentType; signalCount: number } {
  const head = `${fileName}\n${text.slice(0, 600)}`;
  const signalCount = (text.slice(0, 30000).match(CONTRACT_SIGNALS) || []).length;
  if (signalCount < 3) return { type: 'non_contract', signalCount };
  if (/报价单|报价函|报价书|询价单|Quotation|报\s*价\s*单/i.test(head) || (/报价有效期|含税单价|单价.{0,10}数量|报价总额/.test(text) && !/第[一二三四五六七八九十]+条/.test(text.slice(0, 3000)) && /报价/.test(head)))
    return { type: 'quotation', signalCount };
  if (/保密协议|保密合同|NDA|Non-Disclosure|保密承诺书/i.test(head)) return { type: 'nda', signalCount };
  if (/协议/.test(head) && !/合同/.test(text.slice(0, 120))) return { type: 'agreement', signalCount };
  if (/合同|Contract/i.test(head)) return { type: 'contract', signalCount };
  return { type: 'general', signalCount };
}

/** 抽取合同总金额（用于将绝对金额型责任上限换算为比例） */
export function detectContractAmount(text: string): number | undefined {
  const re = /(?:合同(?:总)?(?:金额|价款|总价)|总价款|总金额|含税总价|报价总额|合计金额|合同价)[^。\n]{0,20}?(?:人民币|RMB|￥|¥)?\s*(?:大写[^）)\n]{0,30}[）)]\s*)?(?:[（(]?\s*小写\s*[:：]?\s*)?(?:￥|¥)?\s*([\d,，]+(?:\.\d+)?)\s*(万)?\s*元/;
  const m = text.match(re);
  if (!m) return undefined;
  const v = Number(m[1].replace(/[,，]/g, '')) * (m[2] ? 1e4 : 1);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}
