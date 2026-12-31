import { describe, expect, it } from 'vitest';
import { DESENSITIZED_SAMPLES, EDGE_CASE_SAMPLES } from '../data/samples';
import { cloneRuleConfig, reviewContract } from './analyzer';

describe('LexGuard 合同风险审阅引擎 — 准确性、合理性与异常稳定性测试', () => {
  it('样例1（SaaS采购合同）在甲方采购立场下精准检出五大维度高危风险', () => {
    const sample = DESENSITIZED_SAMPLES[0];
    const report = reviewContract({
      text: sample.content,
      fileName: sample.fileName,
      config: cloneRuleConfig('buyer_strict'),
    });

    expect(report.health.detectedDocType).toBe('contract');
    expect(report.overallRiskLevel).toBe('critical');
    expect(report.overallScore).toBeLessThan(45);

    const hitIds = new Set(report.findings.map((f) => f.ruleId));
    // 付款：80%预付、单方调价、自动续约、先款后票、不退还、不含税
    expect(hitIds.has('PAY-01')).toBe(true);
    expect(hitIds.has('PAY-02')).toBe(true);
    expect(hitIds.has('PAY-03')).toBe(true);
    expect(hitIds.has('PAY-06')).toBe(true);
    expect(hitIds.has('PAY-07')).toBe(true);
    // 交付：3工作日沉默验收、上线即验收、延期免责、3个月短质保
    expect(hitIds.has('DEL-01')).toBe(true);
    expect(hitIds.has('DEL-02')).toBe(true);
    expect(hitIds.has('DEL-03')).toBe(true);
    expect(hitIds.has('DEL-04')).toBe(true);
    // 违约：单方解约、3个月服务费低上限、无限/间接损失、0.5%/日畸高违约金、单方管辖、最终解释权
    expect(hitIds.has('LIA-01')).toBe(true);
    expect(hitIds.has('LIA-03')).toBe(true);
    expect(hitIds.has('LIA-04')).toBe(true);
    expect(hitIds.has('LIA-05')).toBe(true);
    expect(hitIds.has('LIA-07')).toBe(true);
    // 知识产权：定制成果归乙方、侵权转嫁、开源未约定、擅用商标宣传
    expect(hitIds.has('IP-01')).toBe(true);
    expect(hitIds.has('IP-03')).toBe(true);
    expect(hitIds.has('IP-04')).toBe(true);
    expect(hitIds.has('IP-05')).toBe(true);
    // 数据合规：AI训练商用、境外存储、关联方共享、黑客免责、永久保存
    expect(hitIds.has('DAT-01')).toBe(true);
    expect(hitIds.has('DAT-02')).toBe(true);
    expect(hitIds.has('DAT-03')).toBe(true);
    expect(hitIds.has('DAT-05')).toBe(true);
    expect(hitIds.has('DAT-06')).toBe(true);

    // 量化校验提取验证
    const pay01 = report.findings.find((f) => f.ruleId === 'PAY-01');
    expect(pay01?.extractedMetric).toContain('80%');
    const lia05 = report.findings.find((f) => f.ruleId === 'LIA-05');
    expect(lia05?.extractedMetric).toContain('0.5%');

    // 缺失条款提醒（缺少保密条款、安全事件通报、数据销毁等）
    const missIds = new Set(report.missingClauses.map((m) => m.ruleId));
    expect(missIds.has('MIS-03')).toBe(true);
    expect(missIds.has('MIS-12')).toBe(true);
  });

  it('风险等级合理性：同一份偏向卖方的合同在甲方立场比乙方立场风险显著更高', () => {
    const sample = DESENSITIZED_SAMPLES[0];
    const buyerReport = reviewContract({
      text: sample.content,
      fileName: sample.fileName,
      config: cloneRuleConfig('buyer_strict'),
    });
    const vendorReport = reviewContract({
      text: sample.content,
      fileName: sample.fileName,
      config: cloneRuleConfig('vendor_defense'),
    });

    expect(buyerReport.stats.highCount).toBeGreaterThan(vendorReport.stats.highCount + 5);
    expect(buyerReport.overallScore).toBeLessThan(vendorReport.overallScore - 20);
  });

  it('样例2（IT硬件报价单）准确识别为报价单类型并提示缺失报价有效期与发票条款', () => {
    const sample = DESENSITIZED_SAMPLES[1];
    const report = reviewContract({
      text: sample.content,
      fileName: sample.fileName,
      config: cloneRuleConfig('buyer_strict'),
    });

    expect(report.health.detectedDocType).toBe('quotation');
    const hitIds = new Set(report.findings.map((f) => f.ruleId));
    expect(hitIds.has('PAY-01')).toBe(true); // 60%预付
    expect(hitIds.has('PAY-08')).toBe(true); // 不含税/运费另计
    expect(hitIds.has('DEL-02')).toBe(true); // 签收即验收
    expect(hitIds.has('DEL-06')).toBe(true); // 出库风险转移
    expect(hitIds.has('GOV-03')).toBe(true); // 不可抗力含原材料涨价
    expect(hitIds.has('GOV-01')).toBe(true); // 未经同意转包

    const missIds = new Set(report.missingClauses.map((m) => m.ruleId));
    expect(missIds.has('MIS-15')).toBe(true); // 缺失报价有效期
    expect(missIds.has('MIS-09')).toBe(true); // 缺失发票条款
    expect(missIds.has('MIS-05')).toBe(true); // 缺失知识产权侵权担保
  });

  it('样例3（数据开放协议）在乙方供应立场与合规强审立场下精准切换风险焦点', () => {
    const sample = DESENSITIZED_SAMPLES[2];
    const vendorReport = reviewContract({
      text: sample.content,
      fileName: sample.fileName,
      config: cloneRuleConfig('vendor_defense'),
    });
    const dpoReport = reviewContract({
      text: sample.content,
      fileName: sample.fileName,
      config: cloneRuleConfig('compliance_dpo'),
    });

    const vendorIds = new Set(vendorReport.findings.map((f) => f.ruleId));
    expect(vendorIds.has('PAY-04')).toBe(true); // 背靠背付款
    expect(vendorIds.has('PAY-05')).toBe(true); // 120天超长账期
    expect(vendorIds.has('DEL-07')).toBe(true); // 甲方任意变更需求
    expect(vendorIds.has('DEL-08')).toBe(true); // 主观验收标准
    expect(vendorIds.has('LIA-02')).toBe(true); // 甲方无条件任意解约
    expect(vendorIds.has('IP-02')).toBe(true);  // 一揽子IP含背景IP归甲方

    const dpoIds = new Set(dpoReport.findings.map((f) => f.ruleId));
    expect(dpoIds.has('DAT-02')).toBe(true); // 境外数据中心
    expect(dpoIds.has('DAT-03')).toBe(true); // 关联企业共享
    expect(dpoIds.has('DAT-04')).toBe(true); // 7个工作日通报超红线
    expect(dpoIds.has('DAT-05')).toBe(true); // 黑客攻击免责
    expect(dpoIds.has('DAT-07')).toBe(true); // 敏感个人信息无加密脱敏
    expect(dpoIds.has('GOV-04')).toBe(true); // 保密随合同终止
  });

  it('参数化红线动态联动：调高预付款红线后不再误报 PAY-01', () => {
    const cfg = cloneRuleConfig('buyer_strict');
    cfg.thresholds.maxPrepaymentPct = 85;
    const report = reviewContract({
      text: DESENSITIZED_SAMPLES[0].content,
      fileName: DESENSITIZED_SAMPLES[0].fileName,
      config: cfg,
    });
    expect(report.findings.some((f) => f.ruleId === 'PAY-01')).toBe(false);
  });

  it('防误报准确性：合法合规、否定保护类标准条款不应触发误报', () => {
    const cleanContract = `标准软件采购合同
甲方（采购方）：星辰科技有限公司
乙方（供应商）：合规软件有限公司
第一条 价款与发票
本合同总价人民币 500,000 元（含税，增值税税率 6%），乙方应在每次付款前开具增值税专用发票。合同签订后甲方支付 20% 预付款，验收合格后支付 80%。合同期内价格固定不变，乙方不得单方调整价格。本合同期满即终止，不适用自动续约。
第二条 交付与验收
乙方应于 60 日内完成交付。甲方在 15 个工作日内依据附件验收标准组织验收。质保期为 24 个月。
第三条 知识产权
乙方为甲方定制开发的软件及源代码知识产权归甲方所有，乙方原有背景知识产权仍归乙方。乙方保证交付成果不侵犯任何第三方知识产权。
第四条 数据安全与保密
乙方仅在履行本合同范围内处理数据，不得用于模型训练或任何商业用途。全部数据均存储于中国境内，禁止出境。如发生安全事件乙方应在 12 小时内书面通知甲方，合同终止后 10 日内返还并彻底删除全部数据。双方负有保密义务，保密期为合同终止后 5 年。
第五条 违约责任与争议解决
任何一方均不对对方的间接损失、利润损失或商誉损失承担责任。逾期付款按每日万分之三支付违约金。因本合同争议向甲方所在地法院起诉。不可抗力不含商业风险。双方承诺严禁商业贿赂。`;

    const report = reviewContract({
      text: cleanContract,
      fileName: '标准合规合同.txt',
      config: cloneRuleConfig('buyer_strict'),
    });

    expect(report.stats.highCount).toBe(0);
    expect(report.overallScore).toBeGreaterThanOrEqual(85);
    expect(report.overallRiskLevel).toBe('low');
  });

  it('主体自动对调：当文首标注甲方（供应商）、乙方（采购方）时准确映射角色', () => {
    const swappedText = `设备采购合同
甲方（供应商）：宏图设备厂
乙方（采购方）：远大实业公司
第一条 甲方有权随时单方面上调价格。乙方签收即视为验收合格。`;
    const report = reviewContract({
      text: swappedText,
      fileName: '主体对调合同.txt',
      config: cloneRuleConfig('buyer_strict'),
    });
    expect(report.health.partyMapping).toContain('自动对调');
    const hitIds = new Set(report.findings.map((f) => f.ruleId));
    expect(hitIds.has('PAY-02')).toBe(true);
    expect(hitIds.has('DEL-02')).toBe(true);
  });

  it('异常文档稳定性1：扫描件 OCR 断字与页眉页脚噪声自动清洗并准确命中风险', () => {
    const ocrSample = EDGE_CASE_SAMPLES[0];
    const report = reviewContract({
      text: ocrSample.content,
      fileName: ocrSample.fileName,
      config: cloneRuleConfig('buyer_strict'),
    });
    expect(report.health.status).toBe('repaired');
    expect(report.health.ocrNoiseDetected).toBe(true);
    expect(report.health.repairsApplied.length).toBeGreaterThanOrEqual(2);
    const hitIds = new Set(report.findings.map((f) => f.ruleId));
    expect(hitIds.has('PAY-01')).toBe(true); // 70%预付（全角转半角+断字合并后识别！）
    expect(hitIds.has('DEL-01')).toBe(true); // 2个工作日沉默验收
    expect(hitIds.has('IP-01')).toBe(true);  // 定制源码归乙方
    expect(hitIds.has('DAT-01')).toBe(true); // AI模型训练
    expect(hitIds.has('LIA-05')).toBe(true); // 千分之五违约金
  });

  it('异常文档稳定性2：非合同会议纪要误传能准确告警并抑制无关缺失条款刷屏', () => {
    const nonContract = EDGE_CASE_SAMPLES[1];
    const report = reviewContract({
      text: nonContract.content,
      fileName: nonContract.fileName,
      config: cloneRuleConfig('buyer_strict'),
    });
    expect(report.health.detectedDocType).toBe('non_contract');
    expect(report.health.isLikelyNonContract).toBe(true);
    expect(report.health.warnings.some((w) => w.code === 'NON_CONTRACT')).toBe(true);
    expect(report.missingClauses.length).toBe(0);
  });

  it('异常文档稳定性3 & 4：极短文档、严重乱码与空内容均安全处理且绝不崩溃', () => {
    const shortReport = reviewContract({
      text: EDGE_CASE_SAMPLES[2].content,
      fileName: EDGE_CASE_SAMPLES[2].fileName,
      config: cloneRuleConfig('buyer_strict'),
    });
    expect(shortReport.health.isTooShort).toBe(true);
    expect(shortReport.findings.length).toBeGreaterThanOrEqual(2);

    const garbledReport = reviewContract({
      text: EDGE_CASE_SAMPLES[3].content,
      fileName: EDGE_CASE_SAMPLES[3].fileName,
      config: cloneRuleConfig('buyer_strict'),
    });
    expect(garbledReport.health.status).toBe('blocked');
    expect(garbledReport.overallScore).toBe(0);
    expect(garbledReport.health.warnings.some((w) => w.code === 'GARBLED')).toBe(true);

    const emptyReport = reviewContract({
      text: '   ',
      fileName: '空文件.txt',
      config: cloneRuleConfig('buyer_strict'),
    });
    expect(emptyReport.health.status).toBe('blocked');
    expect(emptyReport.health.warnings.some((w) => w.code === 'EMPTY')).toBe(true);
  });
});
