import {
  detectContractAmount,
  detectDocType,
  DOC_TYPE_LABEL,
  normalizeDocumentText,
} from './docHealth';
import { DEFAULT_MISSING_RULES, DEFAULT_RULES } from './rules';
import { detectObligor, detectPartyMap, expandPattern, segmentClauses } from './segmenter';
import type { PartyMap } from './segmenter';
import { ALL_CATEGORIES, CATEGORY_META, STANCE_PROFILES } from './stanceProfiles';
import {
  extractAmounts,
  extractDailyRates,
  extractDurations,
  extractPercents,
  formatYuan,
  hashString,
  splitSentences,
  truncate,
} from './textUtils';
import type {
  CategoryScoreSummary,
  ClauseSegment,
  DocumentHealthReport,
  MissingClauseAlert,
  ReviewReport,
  ReviewRule,
  RiskCategory,
  RiskFinding,
  RiskLevel,
  RuleEngineConfig,
  RuleThresholdConfig,
  StanceId,
} from './types';

export function cloneRuleConfig(stanceId: StanceId = 'buyer_strict'): RuleEngineConfig {
  const profile = STANCE_PROFILES[stanceId];
  return {
    stanceId,
    categoryWeights: { ...profile.categoryWeights },
    thresholds: { ...profile.defaultThresholds },
    rules: DEFAULT_RULES.map((r) => ({
      ...r,
      patterns: [...r.patterns],
      negativePatterns: r.negativePatterns ? [...r.negativePatterns] : undefined,
      stanceSeverity: { ...r.stanceSeverity },
      applicableDocTypes: r.applicableDocTypes ? [...r.applicableDocTypes] : undefined,
    })),
    missingClauseRules: DEFAULT_MISSING_RULES.map((m) => ({
      ...m,
      applicableDocTypes: [...m.applicableDocTypes],
      stanceSeverity: { ...m.stanceSeverity },
      presencePatterns: [...m.presencePatterns],
    })),
  };
}

export function applyStanceToConfig(config: RuleEngineConfig, stanceId: StanceId): RuleEngineConfig {
  const profile = STANCE_PROFILES[stanceId];
  return {
    ...config,
    stanceId,
    categoryWeights: { ...profile.categoryWeights },
    thresholds: { ...profile.defaultThresholds },
  };
}

interface NumericEvalResult {
  triggered: boolean;
  metricLabel?: string;
  escalateToHigh?: boolean;
}

function evaluateNumericRule(
  rule: ReviewRule,
  sentence: string,
  matchedPhrase: string,
  thresholds: RuleThresholdConfig,
  contractAmount?: number,
): NumericEvalResult {
  if (!rule.numericCheck) return { triggered: true };
  // 优先在命中的局部短语内抽取数值，避免同一长句中逗号后的其他分句（如“验收合格后支付80%”或“终止后10日删除”）干扰
  const localScope = matchedPhrase && matchedPhrase.length >= 4 ? matchedPhrase : sentence;

  switch (rule.numericCheck) {
    case 'prepayment_pct': {
      let pcts = extractPercents(localScope);
      if (pcts.length === 0) pcts = extractPercents(sentence);
      if (pcts.length === 0) return { triggered: false };
      const maxPct = Math.max(...pcts.map((p) => p.value));
      if (maxPct <= thresholds.maxPrepaymentPct) return { triggered: false };
      return {
        triggered: true,
        metricLabel: `预付比例 ${maxPct}%（超出企业红线 ${thresholds.maxPrepaymentPct}%）`,
        escalateToHigh: maxPct >= Math.max(50, thresholds.maxPrepaymentPct + 20),
      };
    }

    case 'daily_penalty_pct': {
      let rates = extractDailyRates(localScope);
      if (rates.length === 0) rates = extractDailyRates(sentence);
      if (rates.length === 0) return { triggered: false };
      const maxRate = Math.max(...rates.map((r) => r.pct));
      if (maxRate <= thresholds.maxDailyPenaltyPct + 1e-6) return { triggered: false };
      const annualized = (maxRate * 365).toFixed(1);
      return {
        triggered: true,
        metricLabel: `日违约金 ${maxRate}%（超过红线 ${thresholds.maxDailyPenaltyPct}%，折合年化 ${annualized}%）`,
        escalateToHigh: maxRate >= thresholds.maxDailyPenaltyPct * 2,
      };
    }

    case 'acceptance_days': {
      let durs = extractDurations(localScope);
      if (durs.length === 0) durs = extractDurations(sentence);
      if (durs.length === 0) {
        return {
          triggered: true,
          metricLabel: '存在默示验收条款（未设定足够书面检验期）',
        };
      }
      const minDays = Math.min(...durs.map((d) => d.days));
      if (minDays >= thresholds.minAcceptanceDays) return { triggered: false };
      const raw = durs.find((d) => d.days === minDays)?.raw ?? `${minDays}日`;
      return {
        triggered: true,
        metricLabel: `默示验收期仅 ${raw}（低于企业最低要求 ${thresholds.minAcceptanceDays} 个工作日）`,
        escalateToHigh: minDays <= 5,
      };
    }

    case 'warranty_months': {
      let durs = extractDurations(localScope);
      if (durs.length === 0) durs = extractDurations(sentence);
      if (durs.length === 0) return { triggered: false };
      const minMonths = Math.min(...durs.map((d) => d.months));
      if (minMonths >= thresholds.minWarrantyMonths) return { triggered: false };
      const raw = durs.find((d) => d.months === minMonths)?.raw ?? `${minMonths.toFixed(1)}个月`;
      return {
        triggered: true,
        metricLabel: `质保期仅 ${raw}（低于企业最低标准 ${thresholds.minWarrantyMonths} 个月）`,
        escalateToHigh: minMonths <= 3,
      };
    }

    case 'notice_hours': {
      let durs = extractDurations(localScope);
      if (durs.length === 0) durs = extractDurations(sentence);
      if (durs.length === 0) return { triggered: false };
      const maxHours = Math.max(...durs.map((d) => d.hours));
      if (maxHours <= thresholds.maxNoticeHours) return { triggered: false };
      const raw = durs.find((d) => d.hours === maxHours)?.raw ?? `${Math.round(maxHours)}小时`;
      return {
        triggered: true,
        metricLabel: `安全事件通报时限 ${raw}（约 ${Math.round(maxHours)} 小时，超出红线 ${thresholds.maxNoticeHours} 小时）`,
        escalateToHigh: maxHours >= 72,
      };
    }

    case 'payment_term_days': {
      let durs = extractDurations(localScope);
      if (durs.length === 0) durs = extractDurations(sentence);
      if (durs.length === 0) return { triggered: false };
      const maxDays = Math.max(...durs.map((d) => d.days));
      if (maxDays <= thresholds.maxPaymentTermDays) return { triggered: false };
      const raw = durs.find((d) => d.days === maxDays)?.raw ?? `${Math.round(maxDays)}日`;
      return {
        triggered: true,
        metricLabel: `约定付款账期 ${raw}（约 ${Math.round(maxDays)} 日，超出红线 ${thresholds.maxPaymentTermDays} 日）`,
        escalateToHigh: maxDays >= thresholds.maxPaymentTermDays + 30,
      };
    }

    case 'liability_cap_pct': {
      // 检查是否按百分比限制
      const pcts = extractPercents(sentence);
      if (pcts.length > 0) {
        const minPct = Math.min(...pcts.map((p) => p.value));
        if (minPct >= thresholds.minLiabilityCapPct) return { triggered: false };
        return {
          triggered: true,
          metricLabel: `责任上限仅合同总额的 ${minPct}%（低于企业最低要求 ${thresholds.minLiabilityCapPct}%）`,
          escalateToHigh: minPct <= 30,
        };
      }
      // 检查是否按固定月数服务费限制（如“不超过最近3个月向乙方支付的服务费”“1个月服务费”）
      const monthMatch = sentence.match(/(?:最近|前|近)?\s*(\d+|[一二三四五六七八九十]+)\s*个月.{0,14}(?:服务费|费用|价款)/);
      if (monthMatch) {
        return {
          triggered: true,
          metricLabel: `责任上限被限定为“${monthMatch[0]}”，远低于合同总价 ${thresholds.minLiabilityCapPct}% 要求`,
          escalateToHigh: true,
        };
      }
      // 检查是否按“已支付费用”限制
      if (/已(?:支付|实付|缴纳)(?:的)?(?:服务费|费用|款项|价款)/.test(sentence)) {
        return {
          triggered: true,
          metricLabel: '责任上限限定为“已支付费用”，项目前期违约时赔偿覆盖严重不足',
          escalateToHigh: false,
        };
      }
      // 检查固定金额上限与合同总金额对比
      const amounts = extractAmounts(sentence);
      if (amounts.length > 0 && contractAmount && contractAmount > 0) {
        const capYuan = Math.min(...amounts.map((a) => a.yuan));
        const ratio = (capYuan / contractAmount) * 100;
        if (ratio >= thresholds.minLiabilityCapPct) return { triggered: false };
        return {
          triggered: true,
          metricLabel: `固定赔偿上限 ${formatYuan(capYuan)}，仅占合同总额（${formatYuan(contractAmount)}）的 ${ratio.toFixed(1)}%`,
          escalateToHigh: ratio <= 30,
        };
      }
      return { triggered: false };
    }
  }
}

function resolveEffectiveSeverity(
  rule: ReviewRule,
  stanceId: StanceId,
  sentence: string,
  matchIndex: number,
  partyMap: PartyMap,
): { level: RiskLevel | 'ignore'; harmedParty?: string } {
  if (rule.customSeverityOverride) {
    return { level: rule.customSeverityOverride };
  }

  const base = rule.stanceSeverity[stanceId];
  if (base === 'ignore') return { level: 'ignore' };

  if (rule.harms === 'dynamic') {
    const obligor = detectObligor(sentence, matchIndex, partyMap);
    // 管辖条款特殊判定：若归“乙方/供应方所在地”，则受损方为采购方；若归“甲方/采购方所在地”，则受损方为供应方
    if (rule.id === 'LIA-06') {
      const mentionsSellerLoc = new RegExp(`(?:${partyMap.sellerAliases.join('|')}).{0,4}(?:所在地|住所地|注册地)`).test(sentence);
      const mentionsBuyerLoc = new RegExp(`(?:${partyMap.buyerAliases.join('|')}).{0,4}(?:所在地|住所地|注册地)`).test(sentence);
      if (mentionsSellerLoc && !mentionsBuyerLoc) {
        if (stanceId === 'vendor_defense') return { level: 'ignore', harmedParty: '采购方' };
        return { level: stanceId === 'buyer_strict' ? 'medium' : base, harmedParty: '采购方（需异地赴供应方所在地诉讼）' };
      }
      if (mentionsBuyerLoc && !mentionsSellerLoc) {
        if (stanceId === 'buyer_strict') return { level: 'ignore', harmedParty: '供应方' };
        return { level: stanceId === 'vendor_defense' ? 'medium' : base, harmedParty: '供应方（需异地赴采购方所在地诉讼）' };
      }
      return { level: base, harmedParty: '跨境/异地争议方' };
    }

    // 违约金 / 无限责任 / 单方免责的动态归属：
    if (obligor === 'buyer') {
      if (rule.id === 'LIA-07') {
        // 采购方免责 → 损害供应方
        if (stanceId === 'buyer_strict') return { level: 'low', harmedParty: '供应方（格式条款存在被认定无效风险）' };
        return { level: base, harmedParty: '供应方' };
      }
      if (stanceId === 'vendor_defense') return { level: 'low', harmedParty: '采购方（对等性提示）' };
      return { level: base, harmedParty: '采购方' };
    }
    if (obligor === 'seller') {
      if (rule.id === 'LIA-07') {
        // 供应方免责 → 损害采购方
        if (stanceId === 'vendor_defense') return { level: 'low', harmedParty: '采购方（格式条款存在被认定无效风险）' };
        return { level: base, harmedParty: '采购方' };
      }
      if (stanceId === 'buyer_strict') return { level: 'low', harmedParty: '供应方（对等性提示）' };
      return { level: base, harmedParty: '供应方' };
    }
    return { level: base, harmedParty: '双方 / 义务主体未明确' };
  }

  return {
    level: base,
    harmedParty: rule.harms === 'buyer' ? '采购方 / 甲方' : rule.harms === 'seller' ? '供应方 / 乙方' : '双方 / 监管合规',
  };
}

function safeRegex(pattern: string, flags = 'g'): RegExp | null {
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

const LEVEL_POINTS: Record<RiskLevel, number> = { high: 12, medium: 6, low: 2.5 };
const MISSING_POINTS: Record<RiskLevel, number> = { high: 7, medium: 3.5, low: 1.5 };
const LEVEL_RANK: Record<RiskLevel, number> = { high: 3, medium: 2, low: 1 };

export interface ReviewInput {
  text: string;
  fileName?: string;
  fileFormat?: string;
  fileSizeBytes?: number;
  extraWarnings?: DocumentHealthReport['warnings'];
  config: RuleEngineConfig;
}

export function reviewContract(input: ReviewInput): ReviewReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const fileName = input.fileName || '未命名业务文档.txt';
  const fileFormat = input.fileFormat || 'TXT';
  const fileSizeBytes = input.fileSizeBytes ?? new Blob([input.text || '']).size;
  const { config } = input;
  const stanceProfile = STANCE_PROFILES[config.stanceId];

  // 1. 文档规范化与体检
  const norm = normalizeDocumentText(input.text || '');
  const warnings = [...(input.extraWarnings || []), ...norm.warnings];
  const cleanText = norm.text;

  const { type: detectedDocType } = norm.blocked
    ? { type: 'non_contract' as const }
    : detectDocType(cleanText, fileName);

  const isTooShort = !norm.blocked && cleanText.replace(/\s/g, '').length < 60;
  const isLikelyNonContract = !norm.blocked && detectedDocType === 'non_contract';

  if (isTooShort) {
    warnings.push({
      code: 'TOO_SHORT',
      level: 'warning',
      title: '文档篇幅过短（不足 60 字）',
      detail: '当前正文过短，可能仅为合同片段或摘要，缺失条款提醒仅供参考，建议上传完整协议文本。',
    });
  }
  if (isLikelyNonContract && !isTooShort) {
    warnings.push({
      code: 'NON_CONTRACT',
      level: 'warning',
      title: '疑似非合同 / 业务协议文档',
      detail: '正文中未检测到足够的合同主体、交易条款或签章特征（如甲方/乙方/付款/违约等），可能误传了会议纪要、普通说明或非合同文件。系统仍已尽力完成通用风险扫描。',
    });
  }

  const partyMap = detectPartyMap(cleanText);
  const contractAmount = detectContractAmount(cleanText);
  const segments: ClauseSegment[] = norm.blocked ? [] : segmentClauses(cleanText);

  // 文档标题提取
  const firstLine = cleanText.split('\n')[0]?.trim() || '';
  const documentTitle =
    firstLine.length >= 4 && firstLine.length <= 42 && !/[。；;]/.test(firstLine)
      ? firstLine
      : fileName.replace(/\.[^.]+$/, '');

  // 文档健康度评分
  let healthScore = 100;
  if (norm.blocked) healthScore = 15;
  else {
    if (norm.ocrNoiseDetected) healthScore -= 14;
    if (norm.garbledRatio > 0.02) healthScore -= Math.min(25, Math.round(norm.garbledRatio * 100));
    if (isTooShort) healthScore -= 30;
    if (isLikelyNonContract) healthScore -= 28;
    if (norm.repairs.length >= 2) healthScore -= 6;
    if (warnings.some((w) => w.level === 'error')) healthScore -= 25;
  }
  healthScore = Math.max(10, Math.min(100, healthScore));

  const healthStatus: DocumentHealthReport['status'] = norm.blocked
    ? 'blocked'
    : warnings.some((w) => w.level === 'error' || w.code === 'NON_CONTRACT' || w.code === 'TOO_SHORT')
      ? 'warning'
      : norm.repairs.length > 0
        ? 'repaired'
        : 'healthy';

  const health: DocumentHealthReport = {
    status: healthStatus,
    healthScore,
    fileName,
    fileFormat,
    fileSizeBytes,
    detectedDocType,
    detectedDocTypeLabel: DOC_TYPE_LABEL[detectedDocType],
    charCount: cleanText.length,
    paragraphCount: cleanText ? cleanText.split('\n').filter((l) => l.trim()).length : 0,
    clauseCount: segments.length,
    ocrNoiseDetected: norm.ocrNoiseDetected,
    garbledRatio: norm.garbledRatio,
    isTooShort,
    isLikelyNonContract,
    partyMapping: partyMap.label,
    contractAmount,
    repairsApplied: norm.repairs,
    warnings,
  };

  // 2. 规则引擎逐条评估
  const findings: RiskFinding[] = [];
  const enabledRules = config.rules.filter((r) => r.enabled);
  const rulesEvaluated = enabledRules.length;

  if (!norm.blocked && segments.length > 0) {
    for (const rule of enabledRules) {
      if (rule.applicableDocTypes && !rule.applicableDocTypes.includes(detectedDocType)) continue;
      if (!rule.customSeverityOverride && rule.stanceSeverity[config.stanceId] === 'ignore') continue;

      const compiledPos = rule.patterns
        .map((p) => safeRegex(expandPattern(p, partyMap), 'g'))
        .filter((r): r is RegExp => r !== null);
      const compiledNeg = (rule.negativePatterns || [])
        .map((p) => safeRegex(expandPattern(p, partyMap), 'i'))
        .filter((r): r is RegExp => r !== null);

      let primaryFinding: RiskFinding | null = null;
      const extraLocs: string[] = [];

      for (const seg of segments) {
        const sentences = splitSentences(seg.cleanText);
        let segHit = false;

        for (const sent of sentences) {
          if (compiledNeg.some((neg) => neg.test(sent.text))) continue;

          let matchedPhrase = '';
          let matchIdx = -1;
          for (const re of compiledPos) {
            re.lastIndex = 0;
            const m = re.exec(sent.text);
            if (m) {
              matchedPhrase = m[0];
              matchIdx = m.index;
              break;
            }
          }
          if (matchIdx < 0) continue;

          const numEval = evaluateNumericRule(rule, sent.text, matchedPhrase, config.thresholds, contractAmount);
          if (!numEval.triggered) continue;

          const resolved = resolveEffectiveSeverity(rule, config.stanceId, sent.text, matchIdx, partyMap);
          if (resolved.level === 'ignore') continue;

          let finalLevel: RiskLevel = resolved.level;
          if (numEval.escalateToHigh && finalLevel === 'medium' && !rule.customSeverityOverride) {
            finalLevel = 'high';
          }

          const weight = config.categoryWeights[rule.category] ?? 1.0;
          const scoreImpact = Number((LEVEL_POINTS[finalLevel] * weight).toFixed(1));

          if (!primaryFinding) {
            const fid = `rf-${rule.id}-${seg.id}`;
            primaryFinding = {
              id: fid,
              ruleId: rule.id,
              ruleName: rule.name,
              category: rule.category,
              level: finalLevel,
              scoreImpact,
              clauseId: seg.id,
              clauseNumber: seg.clauseNumber,
              clauseTitle: seg.heading,
              matchedPhrase: truncate(matchedPhrase, 70),
              originalClause: sent.text,
              extractedMetric: numEval.metricLabel,
              harmedParty: resolved.harmedParty,
              analysis: rule.riskAnalysis,
              legalBasis: rule.legalBasis,
              suggestedRevision: rule.suggestedRevision,
              negotiationFallback: rule.negotiationFallback,
              source: 'rule_engine',
            };
            seg.riskIds.push(fid);
          } else if (!segHit) {
            extraLocs.push(`${seg.clauseNumber} ${seg.heading}`);
            seg.riskIds.push(primaryFinding.id);
          }
          segHit = true;
          break; // 同段落同一规则只记一次
        }
      }

      if (primaryFinding) {
        if (extraLocs.length > 0) primaryFinding.additionalLocations = extraLocs;
        findings.push(primaryFinding);
      }
    }
  }

  // 按风险等级高→中→低、扣分权重降序排列
  findings.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.scoreImpact - a.scoreImpact);

  // 3. 缺失条款检测（仅在有效合同/协议/报价单且非严重阻断时评估）
  const missingClauses: MissingClauseAlert[] = [];
  if (!norm.blocked && !isLikelyNonContract) {
    const enabledMissing = config.missingClauseRules.filter((m) => m.enabled);
    for (const mr of enabledMissing) {
      if (!mr.applicableDocTypes.includes(detectedDocType)) continue;
      const lvl = mr.stanceSeverity[config.stanceId];
      if (lvl === 'ignore') continue;

      const present = mr.presencePatterns.some((p) => {
        const re = safeRegex(p, 'i');
        return re ? re.test(cleanText) : false;
      });
      if (!present) {
        missingClauses.push({
          id: `mc-${mr.id}`,
          ruleId: mr.id,
          name: mr.name,
          category: mr.category,
          level: lvl,
          reason: mr.reason,
          recommendedClause: mr.recommendedClause,
          legalBasis: mr.legalBasis,
        });
      }
    }
  }
  missingClauses.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);

  // 4. 分维度汇总与综合安全分计算
  const categorySummaries: CategoryScoreSummary[] = ALL_CATEGORIES.map((cat: RiskCategory) => {
    const catFindings = findings.filter((f) => f.category === cat);
    const catMissing = missingClauses.filter((m) => m.category === cat);
    const highCount = catFindings.filter((f) => f.level === 'high').length;
    const mediumCount = catFindings.filter((f) => f.level === 'medium').length;
    const lowCount = catFindings.filter((f) => f.level === 'low').length;
    const missingCount = catMissing.length;

    const rawPenalty =
      catFindings.reduce((s, f) => s + f.scoreImpact, 0) +
      catMissing.reduce((s, m) => s + MISSING_POINTS[m.level] * (config.categoryWeights[cat] ?? 1), 0);

    // 使用渐近饱和曲线，避免单维度极端扣分失真
    const riskIndex = Math.round(100 * (1 - Math.exp(-rawPenalty / 26)));
    return {
      category: cat,
      label: CATEGORY_META[cat].label,
      highCount,
      mediumCount,
      lowCount,
      missingCount,
      riskIndex,
      safetyScore: 100 - riskIndex,
    };
  });

  const highCount = findings.filter((f) => f.level === 'high').length;
  const mediumCount = findings.filter((f) => f.level === 'medium').length;
  const lowCount = findings.filter((f) => f.level === 'low').length;

  const totalPenalty =
    findings.reduce((s, f) => s + f.scoreImpact, 0) +
    missingClauses.reduce((s, m) => s + MISSING_POINTS[m.level] * (config.categoryWeights[m.category] ?? 1), 0);

  let overallScore: number;
  if (norm.blocked) {
    overallScore = 0;
  } else {
    // 渐近衰减评分：0风险=100分，中度风险≈60-78分，高风险密集≈18-48分
    overallScore = Math.max(8, Math.round(100 * Math.exp(-totalPenalty / 95)));
  }

  let overallRiskLevel: ReviewReport['overallRiskLevel'];
  let overallRiskLabel: string;
  let actionVerdict: string;

  if (norm.blocked) {
    overallRiskLevel = 'critical';
    overallRiskLabel = '文档异常 · 已阻断';
    actionVerdict = '文档存在严重乱码、空内容或格式损坏，已安全拦截，请重新导出标准文档后审阅。';
  } else if (highCount >= 4 || overallScore < 45) {
    overallRiskLevel = 'critical';
    overallRiskLabel = '高危阻断 · 严禁直接签署';
    actionVerdict = `在「${stanceProfile.name}」下检出 ${highCount} 项高风险条款及 ${missingClauses.length} 项缺失条款，强烈建议按红线修订稿退回谈判并由法务复核。`;
  } else if (highCount >= 1 || overallScore < 70) {
    overallRiskLevel = 'high';
    overallRiskLabel = '中高风险 · 需修订后签署';
    actionVerdict = `存在 ${highCount} 项高风险及 ${mediumCount} 项中风险条款，建议优先修改高风险条款并补全核心保护条款后再推进审批。`;
  } else if (mediumCount >= 1 || missingClauses.length >= 2) {
    overallRiskLevel = 'medium';
    overallRiskLabel = '中等关注 · 建议局部优化';
    actionVerdict = '未发现致命红线冲突，但存在若干需关注的商事细节或条款缺失，建议结合谈判空间择优修订。';
  } else {
    overallRiskLevel = 'low';
    overallRiskLabel = '低风险可控 · 符合签署条件';
    actionVerdict = `整体条款结构清晰、权益分配符合「${stanceProfile.name}」风控基线，可正常推进用印流程。`;
  }

  const topCategories = [...categorySummaries]
    .filter((c) => c.riskIndex > 0)
    .sort((a, b) => b.riskIndex - a.riskIndex)
    .slice(0, 3)
    .map((c) => `${c.label}（高危${c.highCount}/中危${c.mediumCount}/缺失${c.missingCount}）`)
    .join('、');

  const executiveSummary = norm.blocked
    ? '文档未通过前置完整性校验，系统未输出误导性评分，请按健康体检提示处理原文件。'
    : `本次审阅依据「${stanceProfile.name}」共扫描 ${segments.length} 个条款段、执行 ${rulesEvaluated} 条审阅规则，识别出 ${findings.length} 项风险点（高风险 ${highCount} 项、中风险 ${mediumCount} 项、低风险 ${lowCount} 项）及 ${missingClauses.length} 项缺失必备条款。${topCategories ? `主要风险集中在：${topCategories}。` : '五大核心维度均未触及红线。'}`;

  const elapsedMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));

  return {
    reportId: `LG-${hashString(`${documentTitle}-${config.stanceId}-${cleanText.length}`).toUpperCase()}`,
    reviewedAt: new Date().toISOString(),
    documentTitle,
    stanceId: config.stanceId,
    stanceName: stanceProfile.name,
    overallScore,
    overallRiskLevel,
    overallRiskLabel,
    executiveSummary,
    actionVerdict,
    health,
    segments,
    findings,
    missingClauses,
    categorySummaries,
    stats: {
      totalFindings: findings.length,
      highCount,
      mediumCount,
      lowCount,
      missingCount: missingClauses.length,
      rulesEvaluated,
      elapsedMs,
    },
  };
}
