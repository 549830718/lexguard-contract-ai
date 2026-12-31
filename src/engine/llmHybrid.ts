import type { LlmConfig, ReviewReport, RiskCategory, RiskFinding, RiskLevel } from './types';

export const DEFAULT_LLM_CONFIG: LlmConfig = {
  enabled: false,
  providerName: 'DeepSeek / OpenAI 兼容接口',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
};

interface LlmSuggestionPayload {
  summary?: string;
  extraFindings?: {
    ruleName: string;
    category: RiskCategory;
    level: RiskLevel;
    clauseNumber?: string;
    originalClause: string;
    analysis: string;
    suggestedRevision: string;
    negotiationFallback?: string;
    legalBasis?: string;
  }[];
}

const VALID_CATS = new Set<RiskCategory>(['payment', 'delivery', 'liability', 'ip', 'data_compliance', 'governance']);
const VALID_LVLS = new Set<RiskLevel>(['high', 'medium', 'low']);

/**
 * 可选的大模型深度语义复核模块（BYOK）：
 * 在本地确定性法务规则引擎结果之上，调用用户自配的 OpenAI-Compatible API
 * 补充发现隐性商业陷阱或复杂语义冲突；若未开启或请求异常，自动无损回退至本地规则引擎结果。
 */
export async function enhanceReportWithLlm(
  rawText: string,
  baseReport: ReviewReport,
  llmConfig: LlmConfig,
): Promise<ReviewReport> {
  if (!llmConfig.enabled || !llmConfig.apiKey.trim() || !llmConfig.baseUrl.trim()) {
    return baseReport;
  }

  const endpoint = `${llmConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const existingNames = baseReport.findings.map((f) => f.ruleName).join('、') || '无';

  const systemPrompt = `你是一位资深中国企业法务与采购合规专家。当前审阅立场为「${baseReport.stanceName}」。
规则引擎已检出以下风险：${existingNames}。
请对合同文本进行补充语义审阅，仅输出规则引擎尚未覆盖的 0-3 条高价值隐性风险，严格返回 JSON 对象：
{"summary":"一句话补充意见","extraFindings":[{"ruleName":"名称","category":"payment|delivery|liability|ip|data_compliance|governance","level":"high|medium|low","clauseNumber":"第X条","originalClause":"原文摘录","analysis":"风险分析","suggestedRevision":"修改建议","negotiationFallback":"谈判底线","legalBasis":"法规依据"}]}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${llmConfig.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: llmConfig.model.trim() || 'deepseek-chat',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: rawText.slice(0, 12000) },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    const content: string = data?.choices?.[0]?.message?.content || '{}';
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    const parsed: LlmSuggestionPayload = JSON.parse(jsonMatch ? jsonMatch[0] : content);

    const extra: RiskFinding[] = (parsed.extraFindings || [])
      .filter((item) => item && item.ruleName && item.originalClause)
      .slice(0, 3)
      .map((item, idx) => {
        const cat: RiskCategory = VALID_CATS.has(item.category) ? item.category : 'governance';
        const lvl: RiskLevel = VALID_LVLS.has(item.level) ? item.level : 'medium';
        return {
          id: `llm-${idx + 1}`,
          ruleId: `AI-0${idx + 1}`,
          ruleName: item.ruleName,
          category: cat,
          level: lvl,
          scoreImpact: lvl === 'high' ? 10 : lvl === 'medium' ? 5 : 2,
          clauseId: baseReport.segments[0]?.id || 'c1',
          clauseNumber: item.clauseNumber || '语义复核',
          clauseTitle: '大模型深度识别',
          matchedPhrase: item.originalClause.slice(0, 60),
          originalClause: item.originalClause,
          analysis: item.analysis,
          legalBasis: item.legalBasis || '《民法典》及相关行业合规规范',
          suggestedRevision: item.suggestedRevision,
          negotiationFallback: item.negotiationFallback || '建议结合商务谈判权重与对方协商明确权责边界。',
          source: 'llm_hybrid',
        };
      });

    return {
      ...baseReport,
      findings: [...baseReport.findings, ...extra],
      stats: {
        ...baseReport.stats,
        totalFindings: baseReport.findings.length + extra.length,
        highCount: baseReport.stats.highCount + extra.filter((e) => e.level === 'high').length,
        mediumCount: baseReport.stats.mediumCount + extra.filter((e) => e.level === 'medium').length,
        lowCount: baseReport.stats.lowCount + extra.filter((e) => e.level === 'low').length,
      },
      llmEnhanced: true,
      llmNotes: parsed.summary || `已通过 ${llmConfig.model} 完成语义复核，补充 ${extra.length} 项深度建议。`,
    };
  } catch (err) {
    return {
      ...baseReport,
      llmEnhanced: false,
      llmNotes: `大模型接口未响应（${err instanceof Error ? err.message : '网络异常'}），已自动保留本地规则引擎完整审阅结果。`,
    };
  } finally {
    clearTimeout(timer);
  }
}
