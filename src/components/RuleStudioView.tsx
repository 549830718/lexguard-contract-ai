import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Plus,
  RotateCcw,
  Scale,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import { downloadTextFile, exportRulesJson } from '../engine/exporters';
import { ALL_CATEGORIES, CATEGORY_META, STANCE_LIST } from '../engine/stanceProfiles';
import type {
  ReviewRule,
  RiskCategory,
  RiskLevel,
  RuleEngineConfig,
  RuleThresholdConfig,
  StanceId,
} from '../engine/types';

interface RuleStudioProps {
  config: RuleEngineConfig;
  onUpdateConfig: (next: RuleEngineConfig) => void;
  onApplyStance: (stanceId: StanceId) => void;
  onResetDefault: () => void;
}

const THRESHOLD_ITEMS: {
  key: keyof RuleThresholdConfig;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  hint: string;
}[] = [
  { key: 'maxPrepaymentPct', label: '预付款比例红线', unit: '%', min: 10, max: 100, step: 5, hint: '合同预付/首付比例超过此值触发告警' },
  { key: 'maxDailyPenaltyPct', label: '逾期日违约金率红线', unit: '%/日', min: 0.01, max: 0.5, step: 0.01, hint: '0.05%/日即万分之五（年化约18.25%）' },
  { key: 'minAcceptanceDays', label: '最低书面验收期限', unit: '工作日', min: 3, max: 30, step: 1, hint: '默示验收期短于此天数触发高危提醒' },
  { key: 'minWarrantyMonths', label: '最低质保期要求', unit: '个月', min: 3, max: 36, step: 3, hint: '质保/免费维保期短于此值触发提醒' },
  { key: 'maxNoticeHours', label: '数据泄露最迟通报', unit: '小时', min: 12, max: 120, step: 12, hint: '安全事件通知时限超过此值触发合规告警' },
  { key: 'minLiabilityCapPct', label: '对方责任上限最低比例', unit: '%', min: 20, max: 200, step: 10, hint: '对方违约赔偿上限低于合同总价该比例触发' },
  { key: 'maxPaymentTermDays', label: '最长可接受付款账期', unit: '日', min: 30, max: 150, step: 15, hint: '面向供应方立场：结算账期超过此值告警' },
];

export const RuleStudioView: React.FC<RuleStudioProps> = ({
  config,
  onUpdateConfig,
  onApplyStance,
  onResetDefault,
}) => {
  const importRef = useRef<HTMLInputElement>(null);
  const [catFilter, setCatFilter] = useState<RiskCategory | 'all'>('all');
  const [showNewForm, setShowNewForm] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [newRule, setNewRule] = useState({
    name: '',
    category: 'payment' as RiskCategory,
    level: 'high' as RiskLevel,
    keywords: '',
    analysis: '',
    revision: '',
    legalBasis: '企业内部法务与采购合规红线',
  });

  const filteredRules = config.rules.filter((r) => (catFilter === 'all' ? true : r.category === catFilter));

  const toggleRule = (id: string) => {
    onUpdateConfig({
      ...config,
      rules: config.rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
    });
  };

  const setRuleSeverity = (id: string, sev: RiskLevel | 'default') => {
    onUpdateConfig({
      ...config,
      rules: config.rules.map((r) =>
        r.id === id ? { ...r, customSeverityOverride: sev === 'default' ? undefined : sev } : r,
      ),
    });
  };

  const deleteCustomRule = (id: string) => {
    onUpdateConfig({
      ...config,
      rules: config.rules.filter((r) => r.id !== id),
    });
  };

  const handleCreateCustomRule = (e: React.FormEvent) => {
    e.preventDefault();
    const keywords = newRule.keywords
      .split(/[，,|、\n]/)
      .map((k) => k.trim())
      .filter(Boolean);
    if (!newRule.name.trim() || keywords.length === 0) return;

    const customId = `CUS-${String(config.rules.filter((r) => r.isCustom).length + 1).padStart(2, '0')}`;
    const created: ReviewRule = {
      id: customId,
      name: newRule.name.trim(),
      category: newRule.category,
      enabled: true,
      isCustom: true,
      harms: 'both',
      description: `企业自定义规则（触发词：${keywords.join(' / ')}）`,
      legalBasis: newRule.legalBasis.trim() || '企业自定义采购/法务风控标准',
      patterns: keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      stanceSeverity: {
        buyer_strict: newRule.level,
        vendor_defense: newRule.level,
        compliance_dpo: newRule.level,
        balanced: newRule.level,
      },
      customSeverityOverride: newRule.level,
      riskAnalysis: newRule.analysis.trim() || `合同正文命中企业自定义风控红线词（${keywords.join(' / ')}），请法务与业务团队重点复核。`,
      suggestedRevision: newRule.revision.trim() || '建议结合企业标准合同范本修订或删除该高风险约定。',
      negotiationFallback: '如对方坚持保留，须提报法务负责人特批。',
    };

    onUpdateConfig({
      ...config,
      rules: [created, ...config.rules],
    });
    setNewRule({
      name: '',
      category: 'payment',
      level: 'high',
      keywords: '',
      analysis: '',
      revision: '',
      legalBasis: '企业内部法务与采购合规红线',
    });
    setShowNewForm(false);
  };

  const handleImportJson = async (file: File) => {
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as RuleEngineConfig;
      if (!parsed.stanceId || !Array.isArray(parsed.rules) || !parsed.thresholds) {
        throw new Error('JSON 缺少必要配置字段');
      }
      onUpdateConfig(parsed);
      setImportNotice(`已成功导入规则包「${file.name}」，共载入 ${parsed.rules.length} 条审阅规则。`);
    } catch (err) {
      setImportNotice(`导入失败：${err instanceof Error ? err.message : '无效 JSON 文件'}`);
    }
    setTimeout(() => setImportNotice(null), 4000);
  };

  return (
    <div className="space-y-6">
      {/* 顶部操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200/90 p-5 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Sliders className="w-5 h-5 text-blue-600" />
            企业立场与审阅规则配置中心
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            所有修改实时生效并自动持久化，返回「智能审阅工作台」即可立即查看最新风控结果。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            新增企业自定义规则
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile(exportRulesJson(config), `法盾智审_规则配置_${config.stanceId}.json`, 'application/json')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            导出规则JSON
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            导入规则包
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportJson(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={onResetDefault}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-medium cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            恢复默认
          </button>
        </div>
      </div>

      {importNotice && (
        <div className="rounded-xl bg-blue-50 border border-blue-200 px-4 py-2.5 text-xs text-blue-900 font-medium">
          {importNotice}
        </div>
      )}

      {/* 新增企业自定义规则表单 */}
      {showNewForm && (
        <form onSubmit={handleCreateCustomRule} className="rounded-2xl bg-white border-2 border-blue-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">新建企业专属审阅规则</h3>
            <span className="text-[11px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full font-medium">
              保存后即刻参与合同扫描
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">规则名称 *</label>
              <input
                required
                value={newRule.name}
                onChange={(e) => setNewRule({ ...newRule, name: e.target.value })}
                placeholder="例如：禁止承兑汇票结算"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">所属风险维度</label>
              <select
                value={newRule.category}
                onChange={(e) => setNewRule({ ...newRule, category: e.target.value as RiskCategory })}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
              >
                {ALL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{CATEGORY_META[c].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">风险等级</label>
              <select
                value={newRule.level}
                onChange={(e) => setNewRule({ ...newRule, level: e.target.value as RiskLevel })}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="high">高风险（阻断级）</option>
                <option value="medium">中风险（关注级）</option>
                <option value="low">低风险（提示级）</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">触发关键词（多个用逗号分隔）*</label>
              <input
                required
                value={newRule.keywords}
                onChange={(e) => setNewRule({ ...newRule, keywords: e.target.value })}
                placeholder="例如：商业承兑汇票, 商票, 抵账, 以物抵债"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">内部规范 / 法规依据</label>
              <input
                value={newRule.legalBasis}
                onChange={(e) => setNewRule({ ...newRule, legalBasis: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">风险分析说明</label>
              <textarea
                rows={2}
                value={newRule.analysis}
                onChange={(e) => setNewRule({ ...newRule, analysis: e.target.value })}
                placeholder="说明该条款给企业法务或财务带来的风险..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">推荐修订条款模板</label>
              <textarea
                rows={2}
                value={newRule.revision}
                onChange={(e) => setNewRule({ ...newRule, revision: e.target.value })}
                placeholder="给出可直接替换的标准红线条款..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-4 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              保存并启用规则
            </button>
          </div>
        </form>
      )}

      {/* 1. 企业立场预设卡片 */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {STANCE_LIST.map((st) => {
          const active = config.stanceId === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onApplyStance(st.id)}
              className={`text-left rounded-2xl p-4 border transition cursor-pointer flex flex-col justify-between ${
                active
                  ? 'bg-slate-900 text-white border-slate-900 shadow-md ring-2 ring-blue-500/40'
                  : 'bg-white text-slate-800 border-slate-200 hover:border-blue-300 hover:shadow-xs'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${active ? 'bg-blue-500/25 text-blue-200' : 'bg-blue-50 text-blue-700'}`}>
                    {st.badge}
                  </span>
                  {active && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                </div>
                <h3 className="text-sm font-bold mt-2">{st.name}</h3>
                <p className={`text-[11px] mt-1 leading-relaxed ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {st.shortDesc}
                </p>
              </div>
              <div className="mt-3 pt-2.5 border-t border-current/10 flex flex-wrap gap-1">
                {st.focusAreas.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                      active ? 'bg-white/10 text-slate-200' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </section>

      {/* 2. 量化红线阈值 + 维度权重调节 */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200/90 p-5 shadow-xs">
          <h3 className="text-sm font-bold text-slate-900 mb-1 flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-blue-600" />
            参数化量化红线阈值（动态校验合同数值）
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            引擎自动提取合同中的百分比、日违约金、验收天数、质保期与通报小时数，与下列企业红线进行数学比对。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {THRESHOLD_ITEMS.map((item) => {
              const val = config.thresholds[item.key];
              return (
                <div key={item.key} className="rounded-xl bg-slate-50/80 border border-slate-200/70 p-3">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-semibold text-slate-800">{item.label}</span>
                    <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                      {val} {item.unit}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={item.min}
                    max={item.max}
                    step={item.step}
                    value={val}
                    onChange={(e) =>
                      onUpdateConfig({
                        ...config,
                        thresholds: { ...config.thresholds, [item.key]: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-blue-600 cursor-pointer"
                  />
                  <div className="text-[10px] text-slate-500 mt-0.5">{item.hint}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 维度评分权重 */}
        <div className="lg:col-span-5 rounded-2xl bg-white border border-slate-200/90 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 mb-1">六大审阅维度风险权重</h3>
            <p className="text-xs text-slate-500 mb-4">
              调高权重会放大该维度风险对综合安全评分与阻断结论的影响。
            </p>
            <div className="space-y-3.5">
              {ALL_CATEGORIES.map((cat) => {
                const meta = CATEGORY_META[cat];
                const w = config.categoryWeights[cat];
                return (
                  <div key={cat}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <div>
                        <span className="font-semibold text-slate-800">{meta.label}</span>
                        <span className="text-[11px] text-slate-400 ml-2">{meta.shortLabel}</span>
                      </div>
                      <span className="font-mono font-bold text-slate-700">{w.toFixed(2)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={w}
                      onChange={(e) =>
                        onUpdateConfig({
                          ...config,
                          categoryWeights: { ...config.categoryWeights, [cat]: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
            <span>已启用规则：{config.rules.filter((r) => r.enabled).length} / {config.rules.length} 条</span>
            <span>缺失条款检查：{config.missingClauseRules.filter((m) => m.enabled).length} / {config.missingClauseRules.length} 项</span>
          </div>
        </div>
      </section>

      {/* 3. 全量审阅规则明细表 */}
      <section className="rounded-2xl bg-white border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200/80 bg-slate-50/70">
          <div className="text-sm font-bold text-slate-900">
            审阅规则库明细（共 {config.rules.length} 条）
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCatFilter('all')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                catFilter === 'all' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              全部维度
            </button>
            {ALL_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCatFilter(c)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                  catFilter === c ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {CATEGORY_META[c].label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="py-2.5 px-4 font-semibold w-16">启用</th>
                <th className="py-2.5 px-3 font-semibold w-24">编号</th>
                <th className="py-2.5 px-3 font-semibold w-28">维度</th>
                <th className="py-2.5 px-3 font-semibold">规则名称与说明</th>
                <th className="py-2.5 px-3 font-semibold w-40">当前立场等级</th>
                <th className="py-2.5 px-4 font-semibold w-20 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRules.map((rule) => {
                const meta = CATEGORY_META[rule.category];
                const defaultSev = rule.stanceSeverity[config.stanceId];
                const currentVal = rule.customSeverityOverride || 'default';
                return (
                  <tr key={rule.id} className={rule.enabled ? 'hover:bg-slate-50/70' : 'opacity-50 bg-slate-50/50'}>
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={() => toggleRule(rule.id)}
                        className="w-4 h-4 accent-blue-600 cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-500">
                      {rule.id}
                      {rule.isCustom && (
                        <span className="ml-1 px-1 py-0.5 rounded bg-blue-100 text-blue-700 text-[9px] font-sans font-bold">
                          自建
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}>
                        {meta.label}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900">{rule.name}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{rule.description}</div>
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={currentVal}
                        onChange={(e) => setRuleSeverity(rule.id, e.target.value as RiskLevel | 'default')}
                        className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        <option value="default">
                          随立场默认 ({defaultSev === 'high' ? '高风险' : defaultSev === 'medium' ? '中风险' : defaultSev === 'low' ? '低风险' : '忽略/有利'})
                        </option>
                        <option value="high">强制 · 高风险</option>
                        <option value="medium">强制 · 中风险</option>
                        <option value="low">强制 · 低风险</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {rule.isCustom ? (
                        <button
                          type="button"
                          onClick={() => deleteCustomRule(rule.id)}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 cursor-pointer"
                          title="删除自定义规则"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400">内置</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
