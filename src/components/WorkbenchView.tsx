import React, { useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Filter,
  Info,
  Layers,
  Printer,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  Wrench,
} from 'lucide-react';
import { DESENSITIZED_SAMPLES, EDGE_CASE_SAMPLES } from '../data/samples';
import {
  buildRevisedContractText,
  downloadTextFile,
  exportReportCsv,
  exportReportHtml,
  exportReportMarkdown,
} from '../engine/exporters';
import { CATEGORY_META, STANCE_LIST } from '../engine/stanceProfiles';
import { formatYuan } from '../engine/textUtils';
import type {
  ClauseSegment,
  MissingClauseAlert,
  ReviewReport,
  RiskCategory,
  RiskFinding,
  RiskLevel,
  StanceId,
} from '../engine/types';
import { RiskRadarChart, ScoreGauge } from './RiskRadarChart';

interface WorkbenchProps {
  report: ReviewReport;
  rawText: string;
  isParsing: boolean;
  isLlmRunning: boolean;
  stanceId: StanceId;
  acceptedFindingIds: Set<string>;
  acceptedMissingIds: Set<string>;
  onSelectStance: (id: StanceId) => void;
  onUploadFile: (file: File) => void;
  onSubmitPastedText: (text: string, title?: string) => void;
  onLoadBuiltIn: (sampleId: string) => void;
  onToggleAcceptFinding: (id: string) => void;
  onToggleAcceptMissing: (id: string) => void;
  onAcceptAllRevisions: () => void;
  onGoToRules: () => void;
}

const LEVEL_BADGE: Record<RiskLevel, { label: string; cls: string; border: string; bar: string }> = {
  high: {
    label: '高风险',
    cls: 'bg-red-50 text-red-700 border-red-200',
    border: 'border-l-red-500',
    bar: 'bg-red-500',
  },
  medium: {
    label: '中风险',
    cls: 'bg-amber-50 text-amber-700 border-amber-200',
    border: 'border-l-amber-500',
    bar: 'bg-amber-500',
  },
  low: {
    label: '低风险',
    cls: 'bg-sky-50 text-sky-700 border-sky-200',
    border: 'border-l-sky-500',
    bar: 'bg-sky-500',
  },
};

function renderHighlightedClause(text: string, phrases: string[]): React.ReactNode {
  const valid = phrases.filter((p) => p && p.length >= 2);
  if (valid.length === 0) return text;
  // 匹配第一个可定位短语并高亮
  for (const phrase of valid) {
    const cleanPhrase = phrase.replace(/…$/, '');
    const idx = text.indexOf(cleanPhrase);
    if (idx >= 0) {
      return (
        <>
          {text.slice(0, idx)}
          <mark className="bg-red-100 text-red-950 rounded px-1 py-0.5 font-medium border-b border-red-400">
            {text.slice(idx, idx + cleanPhrase.length)}
          </mark>
          {text.slice(idx + cleanPhrase.length)}
        </>
      );
    }
  }
  return text;
}

export const WorkbenchView: React.FC<WorkbenchProps> = ({
  report,
  rawText,
  isParsing,
  isLlmRunning,
  stanceId,
  acceptedFindingIds,
  acceptedMissingIds,
  onSelectStance,
  onUploadFile,
  onSubmitPastedText,
  onLoadBuiltIn,
  onToggleAcceptFinding,
  onToggleAcceptMissing,
  onAcceptAllRevisions,
  onGoToRules,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const clauseRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [isDragging, setIsDragging] = useState(false);
  const [leftMode, setLeftMode] = useState<'reader' | 'editor'>('reader');
  const [editorDraft, setEditorDraft] = useState(rawText);
  const [rightTab, setRightTab] = useState<'findings' | 'missing'>('findings');
  const [categoryFilter, setCategoryFilter] = useState<RiskCategory | 'all'>('all');
  const [levelFilter, setLevelFilter] = useState<RiskLevel | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [focusedClauseId, setFocusedClauseId] = useState<string | null>(null);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // 当外部切换文档时同步编辑区草稿
  React.useEffect(() => {
    setEditorDraft(rawText);
    setFocusedClauseId(null);
  }, [rawText]);

  const findingsById = useMemo(() => {
    const map = new Map<string, RiskFinding>();
    report.findings.forEach((f) => map.set(f.id, f));
    return map;
  }, [report.findings]);

  const filteredFindings = useMemo(() => {
    return report.findings.filter((f) => {
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (levelFilter !== 'all' && f.level !== levelFilter) return false;
      if (focusedClauseId && f.clauseId !== focusedClauseId) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${f.ruleName} ${f.ruleId} ${f.originalClause} ${f.analysis} ${f.suggestedRevision}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report.findings, categoryFilter, levelFilter, focusedClauseId, searchQuery]);

  const filteredMissing = useMemo(() => {
    return report.missingClauses.filter((m) => {
      if (categoryFilter !== 'all' && m.category !== categoryFilter) return false;
      if (levelFilter !== 'all' && m.level !== levelFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        if (!`${m.name} ${m.reason} ${m.recommendedClause}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [report.missingClauses, categoryFilter, levelFilter, searchQuery]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const locateClause = (clauseId: string) => {
    setLeftMode('reader');
    setFocusedClauseId(null);
    setTimeout(() => {
      const el = clauseRefs.current[clauseId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('clause-pulse');
        void el.offsetWidth;
        el.classList.add('clause-pulse');
      }
    }, 40);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadFile(file);
  };

  const totalActionable = report.findings.length + report.missingClauses.length;
  const totalAccepted = acceptedFindingIds.size + acceptedMissingIds.size;

  const overallBadgeStyle =
    report.overallRiskLevel === 'critical'
      ? 'bg-red-50 text-red-700 border-red-200'
      : report.overallRiskLevel === 'high'
        ? 'bg-orange-50 text-orange-700 border-orange-200'
        : report.overallRiskLevel === 'medium'
          ? 'bg-amber-50 text-amber-700 border-amber-200'
          : 'bg-emerald-50 text-emerald-700 border-emerald-200';

  return (
    <div className="space-y-5">
      {/* 1. 顶部文档导入与企业立场速切区 */}
      <section className="rounded-2xl bg-white border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80">
          {/* 拖拽上传与快捷样例 */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`lg:col-span-6 p-4 sm:p-5 transition-colors ${
              isDragging ? 'bg-blue-50/90 ring-2 ring-inset ring-blue-400' : 'bg-white'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isParsing}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs transition cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" />
                  {isParsing ? '正在解析文档...' : '上传合同 / 报价单 / 协议'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLeftMode('editor');
                    setEditorDraft('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-medium transition cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  粘贴文本审阅
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".docx,.doc,.pdf,.xlsx,.xls,.csv,.txt,.md,.html,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
              <span className="text-[11px] text-slate-500">支持 DOCX / PDF / XLSX / CSV / TXT · 拖拽即审</span>
            </div>

            {/* 快捷样例与异常测试入口 */}
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">脱敏样例：</span>
              {DESENSITIZED_SAMPLES.map((s, idx) => {
                const active = report.health.fileName === s.fileName;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onLoadBuiltIn(s.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50/70'
                    }`}
                  >
                    样例{idx + 1} · {s.docTypeBadge}
                  </button>
                );
              })}
              <span className="text-slate-300 mx-0.5">|</span>
              <button
                type="button"
                onClick={() => onLoadBuiltIn(EDGE_CASE_SAMPLES[0].id)}
                className={`px-2 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  report.health.fileName === EDGE_CASE_SAMPLES[0].fileName
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-amber-50/70 text-amber-800 border-amber-200 hover:bg-amber-100/80'
                }`}
              >
                OCR残缺件
              </button>
              <button
                type="button"
                onClick={() => onLoadBuiltIn(EDGE_CASE_SAMPLES[3].id)}
                className={`px-2 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  report.health.fileName === EDGE_CASE_SAMPLES[3].fileName
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-red-50/70 text-red-700 border-red-200 hover:bg-red-100/70'
                }`}
              >
                乱码拦截
              </button>
            </div>
          </div>

          {/* 企业立场一键切换 */}
          <div className="lg:col-span-6 p-4 sm:p-5 bg-slate-50/50">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Scale className="w-4 h-4 text-blue-600" />
                当前审阅企业立场（切换后实时重算风险等级与得分）
              </div>
              <button
                type="button"
                onClick={onGoToRules}
                className="text-xs font-medium text-blue-600 hover:text-blue-800 inline-flex items-center gap-0.5 cursor-pointer"
              >
                自定义规则 <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {STANCE_LIST.map((st) => {
                const selected = stanceId === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => onSelectStance(st.id)}
                    className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                      selected
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold truncate">
                        {st.id === 'buyer_strict'
                          ? '甲方 · 采购方'
                          : st.id === 'vendor_defense'
                            ? '乙方 · 供应商'
                            : st.id === 'compliance_dpo'
                              ? '法务数据合规'
                              : '双边平衡'}
                      </span>
                      {selected && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-blue-100" />}
                    </div>
                    <div className={`text-[10px] mt-0.5 truncate ${selected ? 'text-blue-100' : 'text-slate-500'}`}>
                      {st.badge}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 2. 文档体检与异常处理横幅 */}
      <section className="rounded-xl bg-white border border-slate-200/90 px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold border ${
                report.health.status === 'blocked'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : report.health.status === 'warning'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : report.health.status === 'repaired'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {report.health.status === 'blocked' ? (
                <AlertOctagon className="w-3.5 h-3.5" />
              ) : report.health.status === 'warning' ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : report.health.status === 'repaired' ? (
                <Wrench className="w-3.5 h-3.5" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              文档健康度 {report.health.healthScore}/100
            </span>

            <span className="font-semibold text-slate-900">{report.documentTitle}</span>
            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
              {report.health.detectedDocTypeLabel}
            </span>
            <span className="text-slate-500">
              {report.health.charCount.toLocaleString()} 字 · {report.health.clauseCount} 条款段
            </span>
            {report.health.contractAmount && (
              <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                标的额 {formatYuan(report.health.contractAmount)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-500">
            <span>主体映射：{report.health.partyMapping}</span>
            <span className="hidden sm:inline text-slate-300">|</span>
            <span>规则耗时 {report.stats.elapsedMs}ms</span>
          </div>
        </div>

        {/* 自动修复与异常警告详情 */}
        {(report.health.repairsApplied.length > 0 || report.health.warnings.length > 0 || report.llmNotes) && (
          <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-1.5">
            {report.health.repairsApplied.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-blue-800 bg-blue-50/70 border border-blue-100 rounded-lg px-3 py-1.5">
                <Wrench className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span className="font-semibold">异常文档自动清洗修复：</span>
                {report.health.repairsApplied.map((r, i) => (
                  <span key={i} className="px-2 py-0.5 rounded bg-white/90 border border-blue-200 text-[11px]">
                    {r}
                  </span>
                ))}
              </div>
            )}
            {report.health.warnings.map((w, idx) => (
              <div
                key={`${w.code}-${idx}`}
                className={`flex items-start gap-2 text-xs rounded-lg px-3 py-2 border ${
                  w.level === 'error'
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : w.level === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                {w.level === 'error' ? (
                  <AlertOctagon className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                ) : w.level === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-semibold">{w.title}：</span>
                  <span>{w.detail}</span>
                </div>
              </div>
            ))}
            {report.llmNotes && (
              <div className="flex items-center gap-2 text-xs rounded-lg px-3 py-1.5 bg-indigo-50 border border-indigo-200 text-indigo-900">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span>{report.llmNotes}</span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. 核心可视化指标仪表盘（总分仪表盘 + 五维雷达图 + 维度条 & 导出操作） */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 综合评估卡 */}
        <div className="lg:col-span-5 rounded-2xl bg-white border border-slate-200/90 p-5 shadow-xs flex flex-col justify-between">
          <div className="flex items-start gap-4">
            <ScoreGauge score={report.overallScore} level={report.overallRiskLevel} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${overallBadgeStyle}`}>
                  {report.overallRiskLabel}
                </span>
                {isLlmRunning && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-indigo-600 font-medium">
                    <RefreshCw className="w-3 h-3 animate-spin" /> AI 复核中
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-700 font-medium">{report.actionVerdict}</p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{report.executiveSummary}</p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 mt-4 pt-3.5 border-t border-slate-100">
            <div className="rounded-xl bg-red-50/80 border border-red-100 px-3 py-2 text-center">
              <div className="text-lg font-bold text-red-700">{report.stats.highCount}</div>
              <div className="text-[11px] text-red-600 font-medium">高风险项</div>
            </div>
            <div className="rounded-xl bg-amber-50/80 border border-amber-100 px-3 py-2 text-center">
              <div className="text-lg font-bold text-amber-700">{report.stats.mediumCount}</div>
              <div className="text-[11px] text-amber-600 font-medium">中风险项</div>
            </div>
            <div className="rounded-xl bg-sky-50/80 border border-sky-100 px-3 py-2 text-center">
              <div className="text-lg font-bold text-sky-700">{report.stats.lowCount}</div>
              <div className="text-[11px] text-sky-600 font-medium">低风险项</div>
            </div>
            <div className="rounded-xl bg-violet-50/80 border border-violet-100 px-3 py-2 text-center">
              <div className="text-lg font-bold text-violet-700">{report.stats.missingCount}</div>
              <div className="text-[11px] text-violet-600 font-medium">缺失条款</div>
            </div>
          </div>
        </div>

        {/* 五维核心风险雷达图 */}
        <div className="lg:col-span-3 rounded-2xl bg-white border border-slate-200/90 p-4 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-xs font-bold text-slate-800">五大核心维度风险画像</h3>
            <span className="text-[10px] text-slate-400">越外扩风险越高</span>
          </div>
          <div className="flex-1 flex items-center justify-center">
            <RiskRadarChart summaries={report.categorySummaries} />
          </div>
        </div>

        {/* 维度分布与导出操作 */}
        <div className="lg:col-span-4 rounded-2xl bg-white border border-slate-200/90 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-bold text-slate-800">各维度风险分布</h3>
              <span className="text-[11px] text-slate-500">
                已采纳修订 <strong className="text-emerald-600">{totalAccepted}</strong> / {totalActionable}
              </span>
            </div>
            <div className="space-y-2">
              {report.categorySummaries.map((cat) => {
                const meta = CATEGORY_META[cat.category];
                const barColor =
                  cat.riskIndex >= 60 ? 'bg-red-500' : cat.riskIndex >= 30 ? 'bg-amber-500' : 'bg-emerald-500';
                return (
                  <button
                    key={cat.category}
                    type="button"
                    onClick={() => setCategoryFilter(categoryFilter === cat.category ? 'all' : cat.category)}
                    className={`w-full text-left group rounded-lg px-2 py-1 transition cursor-pointer ${
                      categoryFilter === cat.category ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="font-semibold text-slate-700 group-hover:text-blue-700">{meta.label}</span>
                      <span className="text-slate-500">
                        {cat.highCount > 0 && <span className="text-red-600 font-semibold mr-1.5">高{cat.highCount}</span>}
                        {cat.mediumCount > 0 && <span className="text-amber-600 font-semibold mr-1.5">中{cat.mediumCount}</span>}
                        {cat.missingCount > 0 && <span className="text-violet-600 font-semibold mr-1.5">缺{cat.missingCount}</span>}
                        <span>安全分 {cat.safetyScore}</span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                        style={{ width: `${Math.max(4, cat.riskIndex)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 一键导出交付物 */}
          <div className="mt-3.5 pt-3 border-t border-slate-100">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const html = exportReportHtml(report);
                  const w = window.open('', '_blank');
                  if (w) {
                    w.document.write(html);
                    w.document.close();
                  } else {
                    downloadTextFile(html, `${report.documentTitle}_风险审阅报告.html`, 'text/html;charset=utf-8');
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                审阅报告(可打印PDF)
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile(exportReportCsv(report), `${report.documentTitle}_风险清单.csv`, 'text/csv;charset=utf-8')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                CSV清单
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    exportReportMarkdown(report, acceptedFindingIds),
                    `${report.documentTitle}_风险报告.md`,
                    'text/markdown;charset=utf-8',
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-blue-600" />
                Markdown
              </button>
              <button
                type="button"
                onClick={() => {
                  const revised = buildRevisedContractText(rawText, report, acceptedFindingIds, acceptedMissingIds);
                  downloadTextFile(revised, `${report.documentTitle}_修订建议稿.txt`, 'text/plain;charset=utf-8');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                导出修订稿({totalAccepted})
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 4. 左右分栏协同审阅区 */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 左栏：交互式原文高亮阅读器 / 文本编辑器 */}
        <div className="lg:col-span-5 rounded-2xl bg-white border border-slate-200/90 shadow-xs overflow-hidden flex flex-col lg:sticky lg:top-20">
          <div className="flex items-center justify-between px-4 py-3 bg-slate-50/80 border-b border-slate-200/80">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-600" />
              <span className="text-xs font-bold text-slate-800">合同原文联读与高亮定位</span>
            </div>
            <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setLeftMode('reader')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  leftMode === 'reader' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                高亮阅读
              </button>
              <button
                type="button"
                onClick={() => setLeftMode('editor')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  leftMode === 'editor' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                在线编辑 / 粘贴
              </button>
            </div>
          </div>

          {leftMode === 'editor' ? (
            <div className="p-4 space-y-3">
              <textarea
                value={editorDraft}
                onChange={(e) => setEditorDraft(e.target.value)}
                rows={22}
                placeholder="请在此粘贴合同、报价单或协议全文，点击下方「立即智能审阅」即可秒级输出风险分析与红线修改建议..."
                className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-3.5 text-xs leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 focus:bg-white font-sans resize-y"
              />
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-500">
                  已输入 {editorDraft.length.toLocaleString()} 字（可试着修改预付款比例或删除违约条款实时验证）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onSubmitPastedText(editorDraft, '在线编辑审阅文档.txt');
                    setLeftMode('reader');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  立即智能审阅
                </button>
              </div>
            </div>
          ) : (
            <div className="max-h-[760px] overflow-y-auto divide-y divide-slate-100 p-2">
              {report.segments.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <AlertOctagon className="w-9 h-9 text-red-400 mx-auto" />
                  <div className="text-sm font-semibold text-slate-700">当前文档未能提取有效条款文本</div>
                  <p className="text-xs text-slate-500">
                    请查看上方体检告警，或切换至「在线编辑 / 粘贴」输入清晰合同正文，或从上方载入内置脱敏样例。
                  </p>
                </div>
              ) : (
                report.segments.map((seg: ClauseSegment) => {
                  const segRisks = seg.riskIds
                    .map((id) => findingsById.get(id))
                    .filter((f): f is RiskFinding => Boolean(f));
                  const hasHigh = segRisks.some((r) => r.level === 'high');
                  const hasMed = segRisks.some((r) => r.level === 'medium');
                  const isFocused = focusedClauseId === seg.id;
                  const borderCls = hasHigh
                    ? 'border-l-4 border-l-red-500 bg-red-50/35'
                    : hasMed
                      ? 'border-l-4 border-l-amber-400 bg-amber-50/30'
                      : segRisks.length > 0
                        ? 'border-l-4 border-l-sky-400 bg-sky-50/25'
                        : 'border-l-4 border-l-transparent hover:bg-slate-50/70';

                  return (
                    <div
                      key={seg.id}
                      ref={(el) => {
                        clauseRefs.current[seg.id] = el;
                      }}
                      onClick={() => {
                        if (segRisks.length > 0) {
                          setRightTab('findings');
                          setFocusedClauseId(isFocused ? null : seg.id);
                        }
                      }}
                      className={`p-3 rounded-lg my-1 transition ${borderCls} ${
                        segRisks.length > 0 ? 'cursor-pointer' : ''
                      } ${isFocused ? 'ring-2 ring-blue-500 bg-blue-50/40' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold shrink-0">
                            {seg.clauseNumber}
                          </span>
                          <span className="text-xs font-semibold text-slate-800 truncate">{seg.heading}</span>
                        </div>
                        {segRisks.length > 0 && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                              hasHigh
                                ? 'bg-red-100 text-red-700'
                                : hasMed
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-sky-100 text-sky-700'
                            }`}
                          >
                            {segRisks.length} 项风险
                          </span>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed text-slate-700 whitespace-pre-line">
                        {renderHighlightedClause(
                          seg.rawText,
                          segRisks.map((r) => r.matchedPhrase),
                        )}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* 右栏：风险条款清单 & 缺失条款提醒 */}
        <div className="lg:col-span-7 space-y-3">
          {/* 标签栏与筛选器 */}
          <div className="rounded-2xl bg-white border border-slate-200/90 p-3.5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setRightTab('findings')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    rightTab === 'findings' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-red-500" />
                  风险条款清单
                  <span className="px-1.5 py-0.2 rounded-full bg-red-100 text-red-700 text-[10px]">
                    {report.findings.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('missing')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    rightTab === 'missing' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 text-violet-600" />
                  缺失条款提醒
                  <span className="px-1.5 py-0.2 rounded-full bg-violet-100 text-violet-700 text-[10px]">
                    {report.missingClauses.length}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {focusedClauseId && (
                  <button
                    type="button"
                    onClick={() => setFocusedClauseId(null)}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-semibold cursor-pointer"
                  >
                    已筛选单条原文 · 点击查看全部 ×
                  </button>
                )}
                {totalActionable > 0 && (
                  <button
                    type="button"
                    onClick={onAcceptAllRevisions}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    一键采纳全部建议
                  </button>
                )}
              </div>
            </div>

            {/* 筛选行 */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[170px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索条款关键词、规则名、法规..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-400"
                />
              </div>

              <div className="flex items-center gap-1 text-[11px]">
                <Filter className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
                {(['all', 'high', 'medium', 'low'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLevelFilter(lvl)}
                    className={`px-2 py-1 rounded-md font-medium border transition cursor-pointer ${
                      levelFilter === lvl
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {lvl === 'all' ? '全部等级' : LEVEL_BADGE[lvl].label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 内容列表：风险条款 */}
          {rightTab === 'findings' && (
            <div className="space-y-3">
              {filteredFindings.length === 0 ? (
                <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-2">
                  <ShieldCheck className="w-10 h-10 text-emerald-500 mx-auto" />
                  <div className="text-sm font-bold text-slate-800">
                    {report.findings.length === 0
                      ? '当前企业立场下未检出风险条款'
                      : '当前筛选条件下暂无匹配的风险项'}
                  </div>
                  <p className="text-xs text-slate-500">
                    {report.findings.length > 0
                      ? '可点击重置等级/维度筛选，查看完整风险清单。'
                      : '建议切换其他企业立场或检查「缺失条款提醒」标签页以防漏看保护条款。'}
                  </p>
                </div>
              ) : (
                filteredFindings.map((finding) => {
                  const lvl = LEVEL_BADGE[finding.level];
                  const cat = CATEGORY_META[finding.category];
                  const accepted = acceptedFindingIds.has(finding.id);
                  const expanded = expandedCards[finding.id] ?? finding.level === 'high';

                  return (
                    <article
                      key={finding.id}
                      className={`rounded-2xl bg-white border border-slate-200/90 border-l-4 ${lvl.border} shadow-xs overflow-hidden transition`}
                    >
                      <div className="p-4">
                        {/* 头部元数据 */}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${lvl.cls}`}>
                              {lvl.label}
                            </span>
                            <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${cat.bgClass} ${cat.textClass} ${cat.borderClass}`}>
                              {cat.label}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">{finding.ruleId}</span>
                            <h4 className="text-sm font-bold text-slate-900">{finding.ruleName}</h4>
                            {finding.source === 'llm_hybrid' && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-semibold">
                                AI深度复核
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => locateClause(finding.clauseId)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-[11px] font-medium transition cursor-pointer shrink-0"
                          >
                            {finding.clauseNumber} {finding.clauseTitle}
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </div>

                        {/* 量化校验徽章 */}
                        {(finding.extractedMetric || finding.harmedParty) && (
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                            {finding.extractedMetric && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-orange-50 text-orange-800 border border-orange-200 font-semibold">
                                <AlertTriangle className="w-3 h-3 text-orange-600" />
                                {finding.extractedMetric}
                              </span>
                            )}
                            {finding.harmedParty && (
                              <span className="text-slate-500">受影响方：{finding.harmedParty}</span>
                            )}
                          </div>
                        )}

                        {/* 红线对比：原文 vs 修改建议 */}
                        <div className="mt-3 space-y-2">
                          <div className="rounded-xl bg-red-50/60 border border-red-100 px-3 py-2 text-xs">
                            <div className="text-[10px] font-bold text-red-700 uppercase tracking-wide mb-0.5">
                              风险原文摘录
                            </div>
                            <p className="text-red-950/90 leading-relaxed">{finding.originalClause}</p>
                          </div>

                          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-3 py-2 text-xs">
                            <div className="flex items-center justify-between mb-0.5">
                              <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wide">
                                建议红线修订条款（可直接替换）
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopy(finding.id, finding.suggestedRevision)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-900 cursor-pointer"
                              >
                                {copiedId === finding.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                {copiedId === finding.id ? '已复制' : '复制修订稿'}
                              </button>
                            </div>
                            <p className="text-emerald-950 leading-relaxed">{finding.suggestedRevision}</p>
                          </div>
                        </div>

                        {/* 可展开的法理剖析与谈判底线 */}
                        {expanded && (
                          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                            <div>
                              <span className="font-semibold text-slate-800">风险深度剖析：</span>
                              {finding.analysis}
                            </div>
                            <div>
                              <span className="font-semibold text-slate-800">商务谈判底线：</span>
                              {finding.negotiationFallback}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              <span className="font-semibold text-slate-700">法规 / 规范依据：</span>
                              {finding.legalBasis}
                            </div>
                          </div>
                        )}

                        {/* 底部操作条 */}
                        <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCards((prev) => ({ ...prev, [finding.id]: !expanded }))
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            {expanded ? '收起法理与谈判底线' : '展开法理剖析与谈判底线'}
                          </button>

                          <button
                            type="button"
                            onClick={() => onToggleAcceptFinding(finding.id)}
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                              accepted
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400 hover:text-emerald-700'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            {accepted ? '已采纳至修订稿' : '采纳此修订'}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )}

          {/* 内容列表：缺失条款提醒 */}
          {rightTab === 'missing' && (
            <div className="space-y-3">
              {filteredMissing.length === 0 ? (
                <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-2">
                  <ShieldCheck className="w-10 h-10 text-emerald-500 mx-auto" />
                  <div className="text-sm font-bold text-slate-800">暂无缺失必备条款提醒</div>
                  <p className="text-xs text-slate-500">当前文档已覆盖该文档类型与立场下的必备保护条款清单。</p>
                </div>
              ) : (
                filteredMissing.map((item: MissingClauseAlert) => {
                  const lvl = LEVEL_BADGE[item.level];
                  const cat = CATEGORY_META[item.category];
                  const accepted = acceptedMissingIds.has(item.id);
                  return (
                    <article
                      key={item.id}
                      className={`rounded-2xl bg-white border border-slate-200/90 border-l-4 ${lvl.border} p-4 shadow-xs space-y-2.5`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${lvl.cls}`}>
                            {lvl.label}缺失
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${cat.bgClass} ${cat.textClass} ${cat.borderClass}`}>
                            {cat.label}
                          </span>
                          <h4 className="text-sm font-bold text-slate-900">缺失：{item.name}</h4>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">{item.ruleId}</span>
                      </div>

                      <p className="text-xs text-slate-600 leading-relaxed">{item.reason}</p>

                      <div className="rounded-xl bg-violet-50/60 border border-violet-200/80 px-3 py-2 text-xs">
                        <div className="flex items-center justify-between mb-0.5">
                          <span className="text-[10px] font-bold text-violet-800">推荐补全标准条款</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(item.id, item.recommendedClause)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 hover:text-violet-900 cursor-pointer"
                          >
                            {copiedId === item.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedId === item.id ? '已复制' : '复制条款'}
                          </button>
                        </div>
                        <p className="text-violet-950 leading-relaxed">{item.recommendedClause}</p>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] text-slate-500">依据：{item.legalBasis}</span>
                        <button
                          type="button"
                          onClick={() => onToggleAcceptMissing(item.id)}
                          className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                            accepted
                              ? 'bg-violet-600 text-white border-violet-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-violet-400 hover:text-violet-700'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          {accepted ? '已加入补充条款' : '采纳补全至修订稿'}
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
