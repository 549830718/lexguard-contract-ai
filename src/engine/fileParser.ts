import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type { DocumentWarning } from './types';

export interface ParsedDocument {
  text: string;
  fileName: string;
  fileFormat: string;
  fileSizeBytes: number;
  warnings: DocumentWarning[];
}

const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20MB

function hasMagic(bytes: Uint8Array, sig: number[]): boolean {
  if (bytes.length < sig.length) return false;
  return sig.every((b, i) => bytes[i] === b);
}

/**
 * 读取文本字节：先尝试严格 UTF-8，若含解码错误则自动回退 GB18030/GBK，提升国内 Windows 导出 TXT/CSV 兼容性
 */
function decodeTextBuffer(buffer: ArrayBuffer): { text: string; encodingUsed: string } {
  const bytes = new Uint8Array(buffer);
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: utf8, encodingUsed: 'UTF-8' };
  } catch {
    try {
      const gbk = new TextDecoder('gb18030').decode(bytes);
      return { text: gbk, encodingUsed: 'GB18030/GBK' };
    } catch {
      return { text: new TextDecoder('utf-8').decode(bytes), encodingUsed: 'UTF-8 (lossy)' };
    }
  }
}

async function parsePdfBuffer(buffer: ArrayBuffer): Promise<{ text: string; pageCount: number; emptyPages: number }> {
  const pdfjs = await import('pdfjs-dist');
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const pageTexts: string[] = [];
  let emptyPages = 0;

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .filter((s) => s.trim().length > 0);
    const pageStr = strings.join(' ').trim();
    if (pageStr.length < 10) emptyPages++;
    if (pageStr) pageTexts.push(pageStr);
  }

  return { text: pageTexts.join('\n\n'), pageCount, emptyPages };
}

/**
 * 鲁棒多格式文件解析器：
 * 支持 .docx / .pdf / .xlsx / .xls / .csv / .txt / .md / .html / .json
 * 具备魔数校验、空文件防护、超大文件拦截、伪造后缀安全降级、扫描件 PDF 无文字层检测
 */
export async function parseUploadedFile(file: File): Promise<ParsedDocument> {
  const fileName = file.name || '未命名文件';
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const warnings: DocumentWarning[] = [];

  if (file.size === 0) {
    warnings.push({
      code: 'ZERO_BYTE_FILE',
      level: 'error',
      title: '上传文件为空（0 字节）',
      detail: `文件「${fileName}」不含任何数据，请确认文档已正确保存后重新上传。`,
    });
    return { text: '', fileName, fileFormat: ext.toUpperCase() || 'UNKNOWN', fileSizeBytes: 0, warnings };
  }

  if (file.size > MAX_FILE_BYTES) {
    warnings.push({
      code: 'FILE_TOO_LARGE',
      level: 'error',
      title: '文件体积超出上限（20 MB）',
      detail: `当前文件大小 ${(file.size / 1024 / 1024).toFixed(2)} MB，请压缩图片或拆分附件后上传。`,
    });
    return { text: '', fileName, fileFormat: ext.toUpperCase(), fileSizeBytes: file.size, warnings };
  }

  const buffer = await file.arrayBuffer();
  const headBytes = new Uint8Array(buffer.slice(0, 8));

  // 1. DOCX 解析（校验 ZIP 魔数 PK\x03\x04）
  if (ext === 'docx') {
    if (!hasMagic(headBytes, [0x50, 0x4b, 0x03, 0x04])) {
      warnings.push({
        code: 'SPOOFED_DOCX',
        level: 'warning',
        title: '文件格式与后缀不匹配（非标准 DOCX 容器）',
        detail: `「${fileName}」未检测到 Office OpenXML (ZIP) 文件头，可能是旧版 .doc、纯文本改后缀或损坏文件。系统已自动尝试按文本安全降级解析。`,
      });
      const { text } = decodeTextBuffer(buffer);
      return { text, fileName, fileFormat: 'DOCX (降级文本)', fileSizeBytes: file.size, warnings };
    }
    try {
      const result = await mammoth.extractRawText({ arrayBuffer: buffer });
      return { text: result.value || '', fileName, fileFormat: 'DOCX', fileSizeBytes: file.size, warnings };
    } catch (err) {
      warnings.push({
        code: 'DOCX_CORRUPT',
        level: 'error',
        title: 'Word 文档结构损坏无法解压',
        detail: `解析失败：${err instanceof Error ? err.message : '未知错误'}。请尝试用 Word/WPS 重新另存为 .docx 或复制正文粘贴审阅。`,
      });
      return { text: '', fileName, fileFormat: 'DOCX (损坏)', fileSizeBytes: file.size, warnings };
    }
  }

  // 2. 旧版 .doc 提醒
  if (ext === 'doc') {
    if (hasMagic(headBytes, [0xd0, 0xcf, 0x11, 0xe0])) {
      warnings.push({
        code: 'LEGACY_DOC',
        level: 'error',
        title: '检测到旧版二进制 Word 97-2003 (.doc)',
        detail: '浏览器端暂不支持直接解包旧版二进制 .doc，请用 Word/WPS 另存为 .docx 或 .pdf 后上传，或直接复制正文粘贴至审阅框。',
      });
      return { text: '', fileName, fileFormat: 'DOC (旧版)', fileSizeBytes: file.size, warnings };
    }
    const { text } = decodeTextBuffer(buffer);
    return { text, fileName, fileFormat: 'DOC (文本/HTML)', fileSizeBytes: file.size, warnings };
  }

  // 3. PDF 解析（校验 %PDF 魔数 + 扫描件无文本层检测）
  if (ext === 'pdf') {
    if (!hasMagic(headBytes, [0x25, 0x50, 0x44, 0x46])) {
      warnings.push({
        code: 'SPOOFED_PDF',
        level: 'error',
        title: '非标准 PDF 文件头',
        detail: `「${fileName}」未检测到 %PDF 文件头，文件可能已损坏或后缀被误改。`,
      });
      return { text: '', fileName, fileFormat: 'PDF (异常)', fileSizeBytes: file.size, warnings };
    }
    try {
      const { text, pageCount, emptyPages } = await parsePdfBuffer(buffer);
      if (text.trim().length < 20) {
        warnings.push({
          code: 'SCANNED_PDF',
          level: 'error',
          title: `检测到纯图片扫描件 PDF（共 ${pageCount} 页，无可选中文字层）`,
          detail: '该 PDF 为纯图像扫描件且未嵌入 OCR 文本层。建议先使用 WPS / Adobe OCR 识别后导出可编辑文本，或将 OCR 文本粘贴至下方输入框（本引擎支持 OCR 噪声自动清洗）。',
        });
      } else if (emptyPages > 0 && emptyPages / pageCount >= 0.4) {
        warnings.push({
          code: 'PARTIAL_SCANNED_PDF',
          level: 'warning',
          title: `PDF 中有 ${emptyPages}/${pageCount} 页未提取到文字层`,
          detail: '部分页面可能是盖章页或扫描插图，已对可提取页完成审阅，建议人工复核图片附件页。',
        });
      }
      return { text, fileName, fileFormat: `PDF (${pageCount}页)`, fileSizeBytes: file.size, warnings };
    } catch (err) {
      warnings.push({
        code: 'PDF_PARSE_FAIL',
        level: 'error',
        title: 'PDF 解析失败（可能已加密或损坏）',
        detail: `解析异常：${err instanceof Error ? err.message : '未知错误'}。若 PDF 设置了打开密码，请先解密后再上传。`,
      });
      return { text: '', fileName, fileFormat: 'PDF (加密/损坏)', fileSizeBytes: file.size, warnings };
    }
  }

  // 4. Excel / CSV 报价单解析
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
    try {
      const wb = XLSX.read(buffer, { type: 'array' });
      const parts: string[] = [];
      for (const sheetName of wb.SheetNames) {
        const sheet = wb.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
        const lines = rows
          .map((row) =>
            (row as unknown[])
              .map((cell) => String(cell ?? '').trim())
              .filter(Boolean)
              .join(' | '),
          )
          .filter(Boolean);
        if (lines.length) {
          parts.push(`【工作表：${sheetName}】\n${lines.join('\n')}`);
        }
      }
      return {
        text: parts.join('\n\n'),
        fileName,
        fileFormat: ext.toUpperCase(),
        fileSizeBytes: file.size,
        warnings,
      };
    } catch (err) {
      warnings.push({
        code: 'SHEET_CORRUPT',
        level: 'error',
        title: '表格报价单解析失败',
        detail: `文件读取异常：${err instanceof Error ? err.message : '未知错误'}。`,
      });
      return { text: '', fileName, fileFormat: `${ext.toUpperCase()} (损坏)`, fileSizeBytes: file.size, warnings };
    }
  }

  // 5. 纯文本 / Markdown / HTML / JSON
  if (['txt', 'md', 'markdown', 'json', 'html', 'htm', 'rtf'].includes(ext) || ext === '') {
    const { text: rawDecoded, encodingUsed } = decodeTextBuffer(buffer);
    if (encodingUsed !== 'UTF-8') {
      warnings.push({
        code: 'ENCODING_FALLBACK',
        level: 'info',
        title: `已自动识别并转码 ${encodingUsed} 编码`,
        detail: '系统检测到非 UTF-8 中文编码并自动转换为 UTF-8 审阅。',
      });
    }
    const text =
      ext === 'html' || ext === 'htm'
        ? rawDecoded.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '\n')
        : rawDecoded;
    return { text, fileName, fileFormat: ext.toUpperCase() || 'TXT', fileSizeBytes: file.size, warnings };
  }

  // 6. 未知/不支持扩展名（如图片、压缩包、可执行文件）
  warnings.push({
    code: 'UNSUPPORTED_FORMAT',
    level: 'error',
    title: `暂不支持 .${ext} 格式直接解析`,
    detail: '支持格式：.docx、.pdf、.xlsx/.xls/.csv、.txt、.md。若为合同拍照图片，请先经 OCR 转文本后粘贴审阅。',
  });
  return { text: '', fileName, fileFormat: ext.toUpperCase(), fileSizeBytes: file.size, warnings };
}
