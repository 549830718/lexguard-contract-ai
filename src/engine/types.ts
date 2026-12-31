export type RiskCategory =
  | 'payment'
  | 'delivery'
  | 'liability'
  | 'ip'
  | 'data_compliance'
  | 'governance';

export type RiskLevel = 'high' | 'medium' | 'low';

export type StanceId =
  | 'buyer_strict'
  | 'vendor_defense'
  | 'compliance_dpo'
  | 'balanced';

export type DocumentType =
  | 'contract'
  | 'quotation'
  | 'agreement'
  | 'nda'
  | 'general'
  | 'non_contract';

export interface CategoryMeta {
  id: RiskCategory;
  label: string;
  shortLabel: string;
  description: string;
  color: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
}

export interface StanceProfile {
  id: StanceId;
  name: string;
  badge: string;
  shortDesc: string;
  targetRole: string;
  focusAreas: string[];
  categoryWeights: Record<RiskCategory, number>;
  defaultThresholds: RuleThresholdConfig;
}

export interface RuleThresholdConfig {
  maxPrepaymentPct: number;      // 预付款比例红线 (%)
  maxDailyPenaltyPct: number;    // 逾期违约金日率红线 (%)，例如 0.05 代表万分之五
  minAcceptanceDays: number;     // 最低合理验收工作日
  minWarrantyMonths: number;     // 最低合理质保月数
  maxNoticeHours: number;        // 数据安全事件最迟通报小时数
  minLiabilityCapPct: number;    // 对方责任上限占合同总额最低比例 (%)
  maxPaymentTermDays: number;    // 最长可接受付款账期（日）
}

export type NumericCheckType =
  | 'prepayment_pct'
  | 'daily_penalty_pct'
  | 'acceptance_days'
  | 'warranty_months'
  | 'notice_hours'
  | 'liability_cap_pct'
  | 'payment_term_days';

export type PartyRole = 'buyer' | 'seller';

export interface ReviewRule {
  id: string;
  name: string;
  category: RiskCategory;
  enabled: boolean;
  isCustom?: boolean;
  description: string;
  legalBasis: string;
  /** 触发匹配正则字符串列表（任意命中且未被排除即触发） */
  patterns: string[];
  /** 反向排除正则（避免“不得单方调价”“不适用自动续约”等否定表述误报） */
  negativePatterns?: string[];
  /** 数值红线校验器（读取用户配置的阈值动态判定） */
  numericCheck?: NumericCheckType;
  /**
   * 受损方：buyer=损害采购方利益，seller=损害供应方利益，both=双方/合规共性风险，
   * dynamic=运行时根据条款主语判定受损方（如违约金、无限责任）
   */
  harms: PartyRole | 'both' | 'dynamic';
  /** 按企业立场映射的风险等级，ignore 表示在该立场下属有利或非关注项 */
  stanceSeverity: Record<StanceId, RiskLevel | 'ignore'>;
  /** 用户手动覆盖的严重度（在规则配置页手动调整时生效） */
  customSeverityOverride?: RiskLevel;
  /** 风险深度分析模板 */
  riskAnalysis: string;
  /** 标准红线修订条款（可直接替换原文） */
  suggestedRevision: string;
  /** 商务谈判退让底线 */
  negotiationFallback: string;
  /** 适用文档类型（省略则全适用） */
  applicableDocTypes?: DocumentType[];
}

export interface MissingClauseRule {
  id: string;
  name: string;
  category: RiskCategory;
  enabled: boolean;
  applicableDocTypes: DocumentType[];
  stanceSeverity: Record<StanceId, RiskLevel | 'ignore'>;
  /** 只要命中其中任一正则即视为已包含该条款 */
  presencePatterns: string[];
  /** 缺失风险说明 */
  reason: string;
  /** 一键补全的标准条款文本 */
  recommendedClause: string;
  legalBasis: string;
}

export interface RuleEngineConfig {
  stanceId: StanceId;
  categoryWeights: Record<RiskCategory, number>;
  thresholds: RuleThresholdConfig;
  rules: ReviewRule[];
  missingClauseRules: MissingClauseRule[];
}

export interface DocumentWarning {
  code: string;
  level: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
}

export interface DocumentHealthReport {
  status: 'healthy' | 'repaired' | 'warning' | 'blocked';
  healthScore: number;
  fileName: string;
  fileFormat: string;
  fileSizeBytes: number;
  detectedDocType: DocumentType;
  detectedDocTypeLabel: string;
  charCount: number;
  paragraphCount: number;
  clauseCount: number;
  ocrNoiseDetected: boolean;
  garbledRatio: number;
  isTooShort: boolean;
  isLikelyNonContract: boolean;
  partyMapping: string;
  contractAmount?: number;
  repairsApplied: string[];
  warnings: DocumentWarning[];
}

export interface ClauseSegment {
  id: string;
  index: number;
  clauseNumber: string;
  heading: string;
  rawText: string;
  cleanText: string;
  riskIds: string[];
}

export interface RiskFinding {
  id: string;
  ruleId: string;
  ruleName: string;
  category: RiskCategory;
  level: RiskLevel;
  scoreImpact: number;
  clauseId: string;
  clauseNumber: string;
  clauseTitle: string;
  matchedPhrase: string;
  originalClause: string;
  extractedMetric?: string;
  harmedParty?: string;
  analysis: string;
  legalBasis: string;
  suggestedRevision: string;
  negotiationFallback: string;
  source: 'rule_engine' | 'llm_hybrid';
  /** 同一规则在多处命中时的附加位置 */
  additionalLocations?: string[];
}

export interface MissingClauseAlert {
  id: string;
  ruleId: string;
  name: string;
  category: RiskCategory;
  level: RiskLevel;
  reason: string;
  recommendedClause: string;
  legalBasis: string;
}

export interface CategoryScoreSummary {
  category: RiskCategory;
  label: string;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  missingCount: number;
  riskIndex: number; // 0-100, 越高风险越大
  safetyScore: number; // 0-100, 越高越安全
}

export interface ReviewReport {
  reportId: string;
  reviewedAt: string;
  documentTitle: string;
  stanceId: StanceId;
  stanceName: string;
  overallScore: number; // 0-100 安全健康分，越低风险越高
  overallRiskLevel: 'critical' | 'high' | 'medium' | 'low';
  overallRiskLabel: string;
  executiveSummary: string;
  actionVerdict: string;
  health: DocumentHealthReport;
  segments: ClauseSegment[];
  findings: RiskFinding[];
  missingClauses: MissingClauseAlert[];
  categorySummaries: CategoryScoreSummary[];
  stats: {
    totalFindings: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    missingCount: number;
    rulesEvaluated: number;
    elapsedMs: number;
  };
  llmEnhanced?: boolean;
  llmNotes?: string;
}

export interface LlmConfig {
  enabled: boolean;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ReviewHistoryItem {
  id: string;
  documentTitle: string;
  fileName: string;
  stanceId: StanceId;
  stanceName: string;
  overallScore: number;
  overallRiskLevel: ReviewReport['overallRiskLevel'];
  highCount: number;
  mediumCount: number;
  lowCount: number;
  missingCount: number;
  reviewedAt: string;
  rawText: string;
}
