import { CATEGORY_META } from './stanceProfiles';
import type { ReviewReport, RiskLevel, RuleEngineConfig } from './types';

const LEVEL_ZH: Record<RiskLevel, string> = { high: '高风险', medium: '中风险', low: '低风险' };

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function csvCell(s: string): string {
  return `"${String(s ?? '').replace(/"/g, '""')}"`;
}

export function exportReportMarkdown(report: ReviewReport, acceptedIds?: Set<string>): string {
  const lines: string[] = [
    `# 合同风险审阅报告：${report.documentTitle}`,
    '',
    `- **报告编号**：${report.reportId}`,
    `- **审阅时间**：${new Date(report.reviewedAt).toLocaleString('zh-CN')}`,
    `- **企业立场**：${report.stanceName}`,
    `- **文档类型**：${report.health.detectedDocTypeLabel}（健康度 ${report.health.healthScore}/100，共 ${report.health.charCount} 字，${report.health.clauseCount} 个条款段）`,
    `- **综合安全评分**：**${report.overallScore} / 100**（${report.overallRiskLabel}）`,
    `- **审阅结论**：${report.actionVerdict}`,
    '',
    '## 一、执行摘要与五维分布',
    '',
    report.executiveSummary,
    '',
    '| 风险维度 | 高风险 | 中风险 | 低风险 | 缺失条款 | 维度安全分 |',
    '|---|---:|---:|---:|---:|---:|',
    ...report.categorySummaries.map(
      (c) => `| ${c.label} | ${c.highCount} | ${c.mediumCount} | ${c.lowCount} | ${c.missingCount} | ${c.safetyScore} |`,
    ),
    '',
    `## 二、风险条款清单与红线修改建议（共 ${report.findings.length} 项）`,
    '',
  ];

  if (report.findings.length === 0) {
    lines.push('> 当前立场下未检出风险条款。', '');
  } else {
    report.findings.forEach((f, idx) => {
      const adopted = acceptedIds?.has(f.id) ? '【已采纳修订】' : '';
      lines.push(
        `### ${idx + 1}. [${LEVEL_ZH[f.level]}] ${f.ruleName}（${CATEGORY_META[f.category].label} · ${f.ruleId}）${adopted}`,
        `- **条款定位**：${f.clauseNumber} ${f.clauseTitle}${f.additionalLocations?.length ? `（另见：${f.additionalLocations.join('、')}）` : ''}`,
        ...(f.extractedMetric ? [`- **量化校验**：${f.extractedMetric}`] : []),
        ...(f.harmedParty ? [`- **受影响方**：${f.harmedParty}`] : []),
        `- **原文摘录**：`,
        `  > ${f.originalClause}`,
        `- **风险剖析**：${f.analysis}`,
        `- **法规/规范依据**：${f.legalBasis}`,
        `- **建议修订条款（可直接替换）**：`,
        `  > ${f.suggestedRevision}`,
        `- **谈判备选底线**：${f.negotiationFallback}`,
        '',
      );
    });
  }

  lines.push(`## 三、缺失必备条款提醒（共 ${report.missingClauses.length} 项）`, '');
  if (report.missingClauses.length === 0) {
    lines.push('> 当前文档已覆盖必备保护条款清单。', '');
  } else {
    report.missingClauses.forEach((m, idx) => {
      lines.push(
        `### ${idx + 1}. [${LEVEL_ZH[m.level]}] 缺失：${m.name}（${CATEGORY_META[m.category].label}）`,
        `- **缺失风险**：${m.reason}`,
        `- **法规依据**：${m.legalBasis}`,
        `- **推荐补全条款**：`,
        `  > ${m.recommendedClause}`,
        '',
      );
    });
  }

  if (report.health.repairsApplied.length > 0 || report.health.warnings.length > 0) {
    lines.push('## 四、文档体检与异常处理记录', '');
    report.health.repairsApplied.forEach((r) => lines.push(`- [自动修复] ${r}`));
    report.health.warnings.forEach((w) => lines.push(`- [${w.level.toUpperCase()}] ${w.title}：${w.detail}`));
    lines.push('');
  }

  return lines.join('\n');
}

export function exportReportCsv(report: ReviewReport): string {
  const header = ['序号', '类型', '规则编号', '风险维度', '风险等级', '风险项名称', '条款定位', '量化校验', '原文摘录', '风险分析', '修改建议/补全条款', '谈判底线', '法规依据'];
  const rows: string[][] = [header];
  let idx = 1;
  for (const f of report.findings) {
    rows.push([
      String(idx++), '风险条款', f.ruleId, CATEGORY_META[f.category].label, LEVEL_ZH[f.level],
      f.ruleName, `${f.clauseNumber} ${f.clauseTitle}`, f.extractedMetric || '',
      f.originalClause, f.analysis, f.suggestedRevision, f.negotiationFallback, f.legalBasis,
    ]);
  }
  for (const m of report.missingClauses) {
    rows.push([
      String(idx++), '缺失条款', m.ruleId, CATEGORY_META[m.category].label, LEVEL_ZH[m.level],
      `缺失：${m.name}`, '全文未检出', '', '', m.reason, m.recommendedClause, '', m.legalBasis,
    ]);
  }
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export function exportReportHtml(report: ReviewReport): string {
  const badgeColor = (lvl: RiskLevel) =>
    lvl === 'high' ? '#DC2626' : lvl === 'medium' ? '#D97706' : '#0284C7';
  const badgeBg = (lvl: RiskLevel) =>
    lvl === 'high' ? '#FEF2F2' : lvl === 'medium' ? '#FFFBEB' : '#F0F9FF';

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escHtml(report.documentTitle)} - 法盾智审风险报告</title>
<style>
  body { font-family: "PingFang SC","Microsoft YaHei",system-ui,sans-serif; color:#0f172a; margin:0; padding:32px; background:#f8fafc; line-height:1.65; }
  .sheet { max-width:960px; margin:0 auto; background:#fff; border:1px solid #e2e8f0; border-radius:12px; padding:36px 40px; box-shadow:0 4px 20px rgba(15,23,42,.05); }
  h1 { margin:0 0 8px; font-size:22px; color:#0f172a; }
  .meta { color:#475569; font-size:13px; display:flex; flex-wrap:wrap; gap:16px; margin-bottom:20px; padding-bottom:16px; border-bottom:1px solid #e2e8f0; }
  .banner { display:flex; align-items:center; justify-content:space-between; background:#0f172a; color:#fff; border-radius:10px; padding:18px 22px; margin-bottom:24px; }
  .score { font-size:34px; font-weight:700; }
  table { width:100%; border-collapse:collapse; margin:16px 0 24px; font-size:13px; }
  th, td { border:1px solid #e2e8f0; padding:8px 12px; text-align:left; }
  th { background:#f1f5f9; font-weight:600; }
  .card { border:1px solid #e2e8f0; border-radius:10px; padding:16px 18px; margin-bottom:14px; page-break-inside:avoid; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:600; margin-right:8px; }
  .diff-old { background:#fef2f2; border-left:3px solid #dc2626; padding:8px 12px; font-size:13px; color:#7f1d1d; margin:8px 0; }
  .diff-new { background:#ecfdf5; border-left:3px solid #059669; padding:8px 12px; font-size:13px; color:#064e3b; margin:8px 0; }
  .metric { display:inline-block; background:#fff7ed; color:#9a3412; border:1px solid #fed7aa; padding:2px 8px; border-radius:6px; font-size:12px; margin:6px 0; }
  @media print { body { background:#fff; padding:0; } .sheet { box-shadow:none; border:none; padding:0; } }
</style></head><body><div class="sheet">
  <h1>法盾智审 · 合同风险审阅报告</h1>
  <div class="meta">
    <span><strong>文档：</strong>${escHtml(report.documentTitle)}</span>
    <span><strong>立场：</strong>${escHtml(report.stanceName)}</span>
    <span><strong>编号：</strong>${escHtml(report.reportId)}</span>
    <span><strong>类型：</strong>${escHtml(report.health.detectedDocTypeLabel)}</span>
    <span><strong>日期：</strong>${escHtml(new Date(report.reviewedAt).toLocaleString('zh-CN'))}</span>
  </div>
  <div class="banner">
    <div>
      <div style="font-size:12px;opacity:.75;">综合风险评估结论</div>
      <div style="font-size:18px;font-weight:700;margin:2px 0;">${escHtml(report.overallRiskLabel)}</div>
      <div style="font-size:13px;opacity:.9;">${escHtml(report.actionVerdict)}</div>
    </div>
    <div style="text-align:right;min-width:110px;">
      <div class="score">${report.overallScore}<span style="font-size:14px;opacity:.7;"> /100</span></div>
      <div style="font-size:12px;opacity:.75;">高${report.stats.highCount} · 中${report.stats.mediumCount} · 缺${report.stats.missingCount}</div>
    </div>
  </div>
  <h2>一、五维及治理风险分布</h2>
  <table><thead><tr><th>维度</th><th>高风险</th><th>中风险</th><th>低风险</th><th>缺失条款</th><th>维度安全分</th></tr></thead><tbody>
    ${report.categorySummaries.map((c) => `<tr><td>${escHtml(c.label)}</td><td>${c.highCount}</td><td>${c.mediumCount}</td><td>${c.lowCount}</td><td>${c.missingCount}</td><td><strong>${c.safetyScore}</strong></td></tr>`).join('')}
  </tbody></table>
  <h2>二、风险条款清单与修改建议（${report.findings.length} 项）</h2>
  ${report.findings.map((f, i) => `
    <div class="card">
      <div><span class="badge" style="background:${badgeBg(f.level)};color:${badgeColor(f.level)};">${LEVEL_ZH[f.level]}</span><strong>${i + 1}. ${escHtml(f.ruleName)}</strong> <span style="color:#64748b;font-size:12px;">(${escHtml(CATEGORY_META[f.category].label)} · ${escHtml(f.clauseNumber)} ${escHtml(f.clauseTitle)})</span></div>
      ${f.extractedMetric ? `<div class="metric">量化红线校验：${escHtml(f.extractedMetric)}</div>` : ''}
      <div class="diff-old"><strong>原文条款：</strong>${escHtml(f.originalClause)}</div>
      <div style="font-size:13px;color:#334155;margin:6px 0;"><strong>风险剖析：</strong>${escHtml(f.analysis)}</div>
      <div class="diff-new"><strong>建议修订：</strong>${escHtml(f.suggestedRevision)}</div>
      <div style="font-size:12px;color:#475569;"><strong>谈判底线：</strong>${escHtml(f.negotiationFallback)} ｜ <strong>依据：</strong>${escHtml(f.legalBasis)}</div>
    </div>
  `).join('')}
  <h2>三、缺失必备条款提醒（${report.missingClauses.length} 项）</h2>
  ${report.missingClauses.map((m, i) => `
    <div class="card">
      <div><span class="badge" style="background:${badgeBg(m.level)};color:${badgeColor(m.level)};">${LEVEL_ZH[m.level]}</span><strong>${i + 1}. 缺失：${escHtml(m.name)}</strong></div>
      <div style="font-size:13px;color:#334155;margin:6px 0;">${escHtml(m.reason)}</div>
      <div class="diff-new"><strong>建议补全条款：</strong>${escHtml(m.recommendedClause)}</div>
    </div>
  `).join('')}
</div></body></html>`;
}

export function buildRevisedContractText(
  rawText: string,
  report: ReviewReport,
  acceptedFindingIds: Set<string>,
  acceptedMissingIds: Set<string>,
): string {
  let revised = rawText;
  const notes: string[] = [];

  for (const f of report.findings) {
    if (!acceptedFindingIds.has(f.id)) continue;
    if (revised.includes(f.originalClause)) {
      revised = revised.replace(f.originalClause, `${f.suggestedRevision}【已按法盾智审建议修订：${f.ruleName}】`);
    } else {
      notes.push(`- [${f.clauseNumber} ${f.ruleName}] 建议修订为：${f.suggestedRevision}`);
    }
  }

  const additions = report.missingClauses.filter((m) => acceptedMissingIds.has(m.id));
  if (additions.length > 0) {
    revised += '\n\n==================== 补充保护条款（法盾智审建议新增） ====================\n';
    additions.forEach((m, i) => {
      revised += `\n补充第${i + 1}条 ${m.name}\n${m.recommendedClause}\n`;
    });
  }

  if (notes.length > 0) {
    revised += '\n\n==================== 附：未能自动定位替换的修订备注 ====================\n' + notes.join('\n');
  }
  return revised;
}

export function downloadTextFile(content: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportRulesJson(config: RuleEngineConfig): string {
  return JSON.stringify(config, null, 2);
}
