import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  FileSearch,
  FlaskConical,
  GitCompareArrows,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { BenchmarkHistoryView } from './components/BenchmarkHistoryView';
import { LlmSettingsModal } from './components/LlmSettingsModal';
import { RuleStudioView } from './components/RuleStudioView';
import { SampleLabView } from './components/SampleLabView';
import { WorkbenchView } from './components/WorkbenchView';
import { ALL_BUILT_IN_DOCS, DESENSITIZED_SAMPLES } from './data/samples';
import type { SampleDocument } from './data/samples';
import { applyStanceToConfig, cloneRuleConfig, reviewContract } from './engine/analyzer';
import { parseUploadedFile } from './engine/fileParser';
import { DEFAULT_LLM_CONFIG, enhanceReportWithLlm } from './engine/llmHybrid';
import { STANCE_PROFILES } from './engine/stanceProfiles';
import type {
  DocumentWarning,
  LlmConfig,
  ReviewHistoryItem,
  ReviewReport,
  RuleEngineConfig,
  StanceId,
} from './engine/types';

type NavTab = 'workbench' | 'rules' | 'samples' | 'benchmark';

const LS_RULES_KEY = 'lexguard_rule_config_v1';
const LS_HISTORY_KEY = 'lexguard_history_v1';
const LS_LLM_KEY = 'lexguard_llm_v1';

function loadInitialConfig(): RuleEngineConfig {
  try {
    const raw = localStorage.getItem(LS_RULES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as RuleEngineConfig;
      if (parsed?.stanceId && Array.isArray(parsed.rules) && parsed.thresholds) return parsed;
    }
  } catch {}
  return cloneRuleConfig('buyer_strict');
}

function loadInitialHistory(): ReviewHistoryItem[] {
  try {
    const raw = localStorage.getItem(LS_HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function loadInitialLlm(): LlmConfig {
  try {
    const raw = localStorage.getItem(LS_LLM_KEY);
    if (raw) return { ...DEFAULT_LLM_CONFIG, ...JSON.parse(raw) };
  } catch {}
  return DEFAULT_LLM_CONFIG;
}

export default function App() {
  const initialSample = DESENSITIZED_SAMPLES[0];

  const [activeTab, setActiveTab] = useState<NavTab>('workbench');
  const [config, setConfig] = useState<RuleEngineConfig>(loadInitialConfig);
  const [llmConfig, setLlmConfig] = useState<LlmConfig>(loadInitialLlm);
  const [llmModalOpen, setLlmModalOpen] = useState(false);

  const [docState, setDocState] = useState<{
    text: string;
    fileName: string;
    fileFormat: string;
    fileSizeBytes: number;
    extraWarnings: DocumentWarning[];
  }>({
    text: initialSample.content,
    fileName: initialSample.fileName,
    fileFormat: 'TXT',
    fileSizeBytes: new Blob([initialSample.content]).size,
    extraWarnings: [],
  });

  const [isParsing, setIsParsing] = useState(false);
  const [isLlmRunning, setIsLlmRunning] = useState(false);
  const [llmAugmentedReport, setLlmAugmentedReport] = useState<ReviewReport | null>(null);
  const [acceptedFindingIds, setAcceptedFindingIds] = useState<Set<string>>(new Set());
  const [acceptedMissingIds, setAcceptedMissingIds] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<ReviewHistoryItem[]>(loadInitialHistory);

  // 持久化规则配置
  useEffect(() => {
    try {
      localStorage.setItem(LS_RULES_KEY, JSON.stringify(config));
    } catch {}
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_LLM_KEY, JSON.stringify(llmConfig));
    } catch {}
  }, [llmConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(history.slice(0, 15)));
    } catch {}
  }, [history]);

  // 本地确定性规则引擎实时同步计算
  const baseReport = useMemo<ReviewReport>(() => {
    return reviewContract({
      text: docState.text,
      fileName: docState.fileName,
      fileFormat: docState.fileFormat,
      fileSizeBytes: docState.fileSizeBytes,
      extraWarnings: docState.extraWarnings,
      config,
    });
  }, [docState, config]);

  // 可选的大模型深度语义复核
  useEffect(() => {
    setLlmAugmentedReport(null);
    if (!llmConfig.enabled || !llmConfig.apiKey.trim() || baseReport.health.status === 'blocked') {
      setIsLlmRunning(false);
      return;
    }
    let cancelled = false;
    setIsLlmRunning(true);
    enhanceReportWithLlm(docState.text, baseReport, llmConfig).then((enhanced) => {
      if (!cancelled) {
        setLlmAugmentedReport(enhanced);
        setIsLlmRunning(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [baseReport, docState.text, llmConfig]);

  const activeReport = llmAugmentedReport || baseReport;

  // 记录审阅历史（去重同文档同立场）
  useEffect(() => {
    if (!activeReport.documentTitle) return;
    setHistory((prev) => {
      const entry: ReviewHistoryItem = {
        id: `${activeReport.reportId}-${Date.now()}`,
        documentTitle: activeReport.documentTitle,
        fileName: activeReport.health.fileName,
        stanceId: activeReport.stanceId,
        stanceName: activeReport.stanceName,
        overallScore: activeReport.overallScore,
        overallRiskLevel: activeReport.overallRiskLevel,
        highCount: activeReport.stats.highCount,
        mediumCount: activeReport.stats.mediumCount,
        lowCount: activeReport.stats.lowCount,
        missingCount: activeReport.stats.missingCount,
        reviewedAt: activeReport.reviewedAt,
        rawText: docState.text.slice(0, 30000),
      };
      const deduped = prev.filter(
        (h) => !(h.fileName === entry.fileName && h.stanceId === entry.stanceId),
      );
      return [entry, ...deduped].slice(0, 15);
    });
  }, [activeReport.reportId, activeReport.stanceId, activeReport.overallScore]);

  const resetAccepted = () => {
    setAcceptedFindingIds(new Set());
    setAcceptedMissingIds(new Set());
  };

  const handleSelectStance = (stanceId: StanceId) => {
    setConfig((prev) => applyStanceToConfig(prev, stanceId));
    resetAccepted();
  };

  const handleUploadFile = async (file: File) => {
    setIsParsing(true);
    try {
      const parsed = await parseUploadedFile(file);
      setDocState({
        text: parsed.text,
        fileName: parsed.fileName,
        fileFormat: parsed.fileFormat,
        fileSizeBytes: parsed.fileSizeBytes,
        extraWarnings: parsed.warnings,
      });
      resetAccepted();
      setActiveTab('workbench');
    } finally {
      setIsParsing(false);
    }
  };

  const handleSubmitPastedText = (text: string, title = '在线粘贴审阅文本.txt') => {
    setDocState({
      text,
      fileName: title,
      fileFormat: 'TEXT',
      fileSizeBytes: new Blob([text]).size,
      extraWarnings: [],
    });
    resetAccepted();
  };

  const handleLoadBuiltInById = (sampleId: string) => {
    const found = ALL_BUILT_IN_DOCS.find((d) => d.id === sampleId);
    if (!found) return;
    handleLoadSampleDoc(found, false);
  };

  const handleLoadSampleDoc = (doc: SampleDocument, switchStance = false) => {
    if (switchStance) {
      setConfig((prev) => applyStanceToConfig(prev, doc.recommendedStance));
    }
    setDocState({
      text: doc.content,
      fileName: doc.fileName,
      fileFormat: 'TXT',
      fileSizeBytes: new Blob([doc.content]).size,
      extraWarnings: [],
    });
    resetAccepted();
    setActiveTab('workbench');
  };

  const handleToggleAcceptFinding = (id: string) => {
    setAcceptedFindingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleAcceptMissing = (id: string) => {
    setAcceptedMissingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAcceptAll = () => {
    setAcceptedFindingIds(new Set(activeReport.findings.map((f) => f.id)));
    setAcceptedMissingIds(new Set(activeReport.missingClauses.map((m) => m.id)));
  };

  const navItems: { id: NavTab; label: string; icon: React.ReactNode; badge?: string }[] = [
    {
      id: 'workbench',
      label: '智能审阅工作台',
      icon: <FileSearch className="w-4 h-4" />,
      badge: `${activeReport.stats.highCount}高`,
    },
    {
      id: 'rules',
      label: '企业立场与规则配置',
      icon: <Sliders className="w-4 h-4" />,
      badge: `${config.rules.filter((r) => r.enabled).length}条`,
    },
    {
      id: 'samples',
      label: '脱敏样例与异常实验室',
      icon: <FlaskConical className="w-4 h-4" />,
      badge: '7例',
    },
    {
      id: 'benchmark',
      label: '四立场对比与历史',
      icon: <GitCompareArrows className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FB] text-slate-900">
      {/* 顶部权威导航栏 */}
      <header className="sticky top-0 z-40 bg-[#0B1220] text-white border-b border-slate-800 shadow-sm">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* 品牌 Logo */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-md shadow-blue-900/40">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm sm:text-base font-bold tracking-tight">法盾智审 LexGuard AI</span>
                <span className="hidden md:inline-block px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-400/30 text-[10px] font-semibold">
                  v1.0
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                合同与业务文档风险审阅智能体 · 法务与采购防漏审引擎
              </p>
            </div>
          </div>

          {/* 导航 Tab */}
          <nav className="hidden lg:flex items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  {item.icon}
                  {item.label}
                  {item.badge && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        active ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* 右侧引擎状态与设置 */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/90 border border-slate-700 text-[11px] text-slate-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              {STANCE_PROFILES[config.stanceId].name.split(' ')[0]}
            </span>
            <button
              type="button"
              onClick={() => setLlmModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                llmConfig.enabled && llmConfig.apiKey
                  ? 'bg-indigo-600/30 border-indigo-400 text-indigo-200'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              <span>{llmConfig.enabled && llmConfig.apiKey ? '混合AI已启用' : 'AI引擎设置'}</span>
            </button>
          </div>
        </div>

        {/* 移动端/中屏次级导航 */}
        <div className="lg:hidden border-t border-slate-800 px-3 py-2 flex items-center gap-1.5 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                activeTab === item.id ? 'bg-blue-600 text-white' : 'bg-slate-800/80 text-slate-300'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* 主内容区 */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
        {activeTab === 'workbench' && (
          <WorkbenchView
            report={activeReport}
            rawText={docState.text}
            isParsing={isParsing}
            isLlmRunning={isLlmRunning}
            stanceId={config.stanceId}
            acceptedFindingIds={acceptedFindingIds}
            acceptedMissingIds={acceptedMissingIds}
            onSelectStance={handleSelectStance}
            onUploadFile={handleUploadFile}
            onSubmitPastedText={handleSubmitPastedText}
            onLoadBuiltIn={handleLoadBuiltInById}
            onToggleAcceptFinding={handleToggleAcceptFinding}
            onToggleAcceptMissing={handleToggleAcceptMissing}
            onAcceptAllRevisions={handleAcceptAll}
            onGoToRules={() => setActiveTab('rules')}
          />
        )}

        {activeTab === 'rules' && (
          <RuleStudioView
            config={config}
            onUpdateConfig={setConfig}
            onApplyStance={handleSelectStance}
            onResetDefault={() => setConfig(cloneRuleConfig('buyer_strict'))}
          />
        )}

        {activeTab === 'samples' && <SampleLabView onLoadSample={handleLoadSampleDoc} />}

        {activeTab === 'benchmark' && (
          <BenchmarkHistoryView
            currentText={docState.text}
            currentFileName={docState.fileName}
            config={config}
            history={history}
            onSwitchStanceAndView={(sid) => {
              handleSelectStance(sid);
              setActiveTab('workbench');
            }}
            onRestoreHistory={(item) => {
              setConfig((prev) => applyStanceToConfig(prev, item.stanceId));
              setDocState({
                text: item.rawText,
                fileName: item.fileName,
                fileFormat: 'HISTORY',
                fileSizeBytes: new Blob([item.rawText]).size,
                extraWarnings: [],
              });
              resetAccepted();
              setActiveTab('workbench');
            }}
            onClearHistory={() => setHistory([])}
          />
        )}
      </main>

      {/* 底部合规免责声明 */}
      <footer className="border-t border-slate-200/80 bg-white/80 py-3.5 px-4 text-center text-[11px] text-slate-500">
        法盾智审 LexGuard AI（作业编号 0331）· 本地法务规则引擎 + 量化红线校验 + 异常文档体检流水线 · 审阅意见供法务与采购辅助决策参考，重大交易请结合执业律师终审。
      </footer>

      <LlmSettingsModal
        open={llmModalOpen}
        config={llmConfig}
        onSave={setLlmConfig}
        onClose={() => setLlmModalOpen(false)}
      />
    </div>
  );
}
