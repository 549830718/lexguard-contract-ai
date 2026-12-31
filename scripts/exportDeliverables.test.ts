import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESENSITIZED_SAMPLES } from '../src/data/samples';
import { cloneRuleConfig, reviewContract } from '../src/engine/analyzer';
import {
  exportReportCsv,
  exportReportHtml,
  exportReportMarkdown,
  exportRulesJson,
} from '../src/engine/exporters';
import { CATEGORY_META, STANCE_LIST } from '../src/engine/stanceProfiles';
import type { StanceId } from '../src/engine/types';

const OUT_DIR = join(process.cwd(), 'deliverables', 'reports');

describe('导出交付物报告与规则手册', () => {
  it('生成 3 份脱敏合同的风险清单、修改建议报告及企业立场规则配置手册', () => {
    mkdirSync(OUT_DIR, { recursive: true });

    const targets: { idx: number; stance: StanceId; suffix: string }[] = [
      { idx: 0, stance: 'buyer_strict', suffix: '甲方采购立场' },
      { idx: 1, stance: 'buyer_strict', suffix: '甲方采购立场' },
      { idx: 2, stance: 'compliance_dpo', suffix: '法务合规强审' },
      { idx: 2, stance: 'vendor_defense', suffix: '乙方供应立场' },
    ];

    for (const t of targets) {
      const doc = DESENSITIZED_SAMPLES[t.idx];
      const cfg = cloneRuleConfig(t.stance);
      const report = reviewContract({
        text: doc.content,
        fileName: doc.fileName,
        config: cfg,
      });
      const baseName = `报告${t.idx + 1}_${doc.title.replace(/\s+/g, '')}_${t.suffix}`;
      writeFileSync(join(OUT_DIR, `${baseName}.md`), exportReportMarkdown(report), 'utf-8');
      writeFileSync(join(OUT_DIR, `${baseName}.csv`), exportReportCsv(report), 'utf-8');
      writeFileSync(join(OUT_DIR, `${baseName}.html`), exportReportHtml(report), 'utf-8');
      expect(report.findings.length).toBeGreaterThan(0);
    }

    // 导出规则配置 JSON 包（采购方 & 合规强审）
    const buyerCfg = cloneRuleConfig('buyer_strict');
    const dpoCfg = cloneRuleConfig('compliance_dpo');
    writeFileSync(join(OUT_DIR, '企业立场规则配置包_甲方采购严控.json'), exportRulesJson(buyerCfg), 'utf-8');
    writeFileSync(join(OUT_DIR, '企业立场规则配置包_法务数据合规.json'), exportRulesJson(dpoCfg), 'utf-8');

    // 生成规则配置手册 Markdown
    const manualLines = [
      '# 法盾智审（LexGuard AI）企业立场与审阅规则配置手册',
      '',
      '## 一、四大内置企业立场预设对比',
      '',
      '| 立场名称 | 定位标签 | 适用角色 | 预付红线 | 日违约金红线 | 最低验收期 | 最低质保期 | 通报上限 |',
      '|---|---|---|---:|---:|---:|---:|---:|',
      ...STANCE_LIST.map(
        (s) =>
          `| ${s.name} | ${s.badge} | ${s.targetRole} | ${s.defaultThresholds.maxPrepaymentPct}% | ${s.defaultThresholds.maxDailyPenaltyPct}%/日 | ${s.defaultThresholds.minAcceptanceDays}工作日 | ${s.defaultThresholds.minWarrantyMonths}个月 | ${s.defaultThresholds.maxNoticeHours}小时 |`,
      ),
      '',
      `## 二、内置高风险审阅规则矩阵（共 ${buyerCfg.rules.length} 条）`,
      '',
      '| 编号 | 维度 | 规则名称 | 甲方采购 | 乙方供应 | 合规强审 | 双边平衡 | 法规依据 |',
      '|---|---|---|---|---|---|---|---|',
      ...buyerCfg.rules.map((r) => {
        const zh = (v: string) => (v === 'high' ? '高危' : v === 'medium' ? '中危' : v === 'low' ? '低危' : '忽略/有利');
        return `| ${r.id} | ${CATEGORY_META[r.category].label} | ${r.name} | ${zh(r.stanceSeverity.buyer_strict)} | ${zh(r.stanceSeverity.vendor_defense)} | ${zh(r.stanceSeverity.compliance_dpo)} | ${zh(r.stanceSeverity.balanced)} | ${r.legalBasis} |`;
      }),
      '',
      `## 三、缺失必备条款检查清单（共 ${buyerCfg.missingClauseRules.length} 项）`,
      '',
      '| 编号 | 维度 | 必备条款名称 | 甲方采购 | 乙方供应 | 合规强审 | 法规依据 |',
      '|---|---|---|---|---|---|---|',
      ...buyerCfg.missingClauseRules.map((m) => {
        const zh = (v: string) => (v === 'high' ? '高危' : v === 'medium' ? '中危' : v === 'low' ? '低危' : '忽略');
        return `| ${m.id} | ${CATEGORY_META[m.category].label} | ${m.name} | ${zh(m.stanceSeverity.buyer_strict)} | ${zh(m.stanceSeverity.vendor_defense)} | ${zh(m.stanceSeverity.compliance_dpo)} | ${m.legalBasis} |`;
      }),
      '',
    ];
    writeFileSync(join(OUT_DIR, '企业立场与审阅规则配置手册.md'), manualLines.join('\n'), 'utf-8');
  });
});
