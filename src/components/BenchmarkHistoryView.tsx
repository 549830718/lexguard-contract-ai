import React, { useMemo } from 'react';
import { ArrowRight, Clock, GitCompareArrows, Trash2 } from 'lucide-react';
import { applyStanceToConfig, reviewContract } from '../engine/analyzer';
import { STANCE_LIST } from '../engine/stanceProfiles';
import type { ReviewHistoryItem, RuleEngineConfig, StanceId } from '../engine/types';

interface BenchmarkHistoryProps {
  currentText: string;
  currentFileName: string;
  config: RuleEngineConfig;
  history: ReviewHistoryItem[];
  onSwitchStanceAndView: (stanceId: StanceId) => void;
  onRestoreHistory: (item: ReviewHistoryItem) => void;
  onClearHistory: () => void;
}

export const BenchmarkHistoryView: React.FC<BenchmarkHistoryProps> = ({
  currentText,
  currentFileName,
  config,
  history,
  onSwitchStanceAndView,
  onRestoreHistory,
  onClearHistory,
}) => {
  // 对当前文档同时运行全部 4 种企业立场，实时直观展示立场规则差异与风险定级合理性
  const crossStanceResults = useMemo(() => {
    return STANCE_LIST.map((profile) => {
      const cfg = applyStanceToConfig(config, profile.id);
      const rep = reviewContract({
        text: currentText,
        fileName: currentFileName,
        config: cfg,
      });
      return { profile, report: rep };
    });
  }, [currentText, currentFileName, config]);

  return (
    <div className="space-y-6">
      {/* 四立场同文实时对比矩阵 */}
      <section className="rounded-2xl bg-white border border-slate-200/90 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <GitCompareArrows className="w-5 h-5 text-blue-600" />
              同一文档 · 四大企业立场风险定级实时对比
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              当前对比文档：<strong className="text-slate-800">{crossStanceResults[0]?.report.documentTitle}</strong> —— 直观验证引擎如何依据企业立场精准区分“对我方高危”与“对我方有利/免警报”条款。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {crossStanceResults.map(({ profile, report }) => {
            const isCurrent = config.stanceId === profile.id;
            const scoreColor =
              report.overallScore < 45
                ? 'text-red-600'
                : report.overallScore < 70
                  ? 'text-orange-600'
                  : report.overallScore < 85
                    ? 'text-amber-600'
                    : 'text-emerald-600';

            return (
              <div
                key={profile.id}
                className={`rounded-2xl p-4 border flex flex-col justify-between transition ${
                  isCurrent
                    ? 'bg-blue-50/45 border-blue-400 ring-2 ring-blue-500/20'
                    : 'bg-slate-50/60 border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-slate-900">{profile.name}</span>
                    {isCurrent && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-semibold">
                        当前
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex items-baseline justify-between">
                    <div>
                      <span className={`text-3xl font-extrabold tracking-tight ${scoreColor}`}>
                        {report.overallScore}
                      </span>
                      <span className="text-xs text-slate-400 ml-1">/ 100</span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-600">
                      {report.overallRiskLabel.split(' · ')[0]}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-1 mt-3 text-center">
                    <div className="rounded-lg bg-red-50 py-1.5">
                      <div className="text-xs font-bold text-red-700">{report.stats.highCount}</div>
                      <div className="text-[10px] text-red-600">高危</div>
                    </div>
                    <div className="rounded-lg bg-amber-50 py-1.5">
                      <div className="text-xs font-bold text-amber-700">{report.stats.mediumCount}</div>
                      <div className="text-[10px] text-amber-600">中危</div>
                    </div>
                    <div className="rounded-lg bg-sky-50 py-1.5">
                      <div className="text-xs font-bold text-sky-700">{report.stats.lowCount}</div>
                      <div className="text-[10px] text-sky-600">低危</div>
                    </div>
                    <div className="rounded-lg bg-violet-50 py-1.5">
                      <div className="text-xs font-bold text-violet-700">{report.stats.missingCount}</div>
                      <div className="text-[10px] text-violet-600">缺失</div>
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-200/70 space-y-1">
                    <div className="text-[10px] font-semibold text-slate-500">本立场 Top 风险焦点：</div>
                    {report.findings.length === 0 ? (
                      <div className="text-[11px] text-emerald-700">无触发风险项</div>
                    ) : (
                      report.findings.slice(0, 3).map((f) => (
                        <div key={f.id} className="text-[11px] text-slate-700 truncate">
                          • <span className={f.level === 'high' ? 'text-red-600 font-semibold' : 'text-amber-700'}>[{f.level === 'high' ? '高' : f.level === 'medium' ? '中' : '低'}]</span> {f.ruleName}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSwitchStanceAndView(profile.id)}
                  className="mt-4 w-full inline-flex items-center justify-center gap-1 py-2 rounded-xl bg-white hover:bg-blue-600 text-slate-700 hover:text-white border border-slate-200 hover:border-blue-600 text-xs font-semibold transition cursor-pointer"
                >
                  切换至此立场查看详情
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 审阅历史记录 */}
      <section className="rounded-2xl bg-white border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50/70 border-b border-slate-200/80">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            本地审阅历史记录（最近 {history.length} 条）
          </h3>
          {history.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-600 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空记录
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            暂无审阅历史，上传或切换合同审阅后会自动留痕。
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {history.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70 transition"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 truncate">{item.documentTitle}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-medium">
                      {item.stanceName}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {new Date(item.reviewedAt).toLocaleString('zh-CN')} · 安全分 <strong className="text-slate-800">{item.overallScore}</strong> · 高危 {item.highCount} / 中危 {item.mediumCount} / 缺失 {item.missingCount}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRestoreHistory(item)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  载入复看
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
