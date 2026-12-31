import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Download,
  FileText,
  FlaskConical,
  ShieldCheck,
} from 'lucide-react';
import { DESENSITIZED_SAMPLES, EDGE_CASE_SAMPLES } from '../data/samples';
import type { SampleDocument } from '../data/samples';
import { downloadTextFile } from '../engine/exporters';
import { STANCE_PROFILES } from '../engine/stanceProfiles';

interface SampleLabProps {
  onLoadSample: (doc: SampleDocument, switchStance?: boolean) => void;
}

export const SampleLabView: React.FC<SampleLabProps> = ({ onLoadSample }) => {
  return (
    <div className="space-y-6">
      {/* 脱敏合同样例区 */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              脱敏业务文档样例库（覆盖合同 · 报价单 · 合作协议）
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              全部主体与编号均已完成合规脱敏，涵盖采购、IT 硬件、数据开放三大高频企业审阅场景，支持一键载入工作台或下载原件测试上传。
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
            3 份完整脱敏样例 · 可直接用于验收演示
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {DESENSITIZED_SAMPLES.map((doc, idx) => (
            <article
              key={doc.id}
              className="rounded-2xl bg-white border border-slate-200/90 p-5 shadow-xs flex flex-col justify-between hover:border-blue-300 transition"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-bold">
                    样例 {idx + 1} · {doc.docTypeBadge}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    推荐：{STANCE_PROFILES[doc.recommendedStance].name.split(' ')[0]}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 mt-3">{doc.title}</h3>
                <p className="text-xs text-slate-600 leading-relaxed mt-2">{doc.summary}</p>

                <div className="mt-3.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">预设核心考核风险点：</div>
                  <div className="flex flex-wrap gap-1.5">
                    {doc.highlights.map((h) => (
                      <span
                        key={h}
                        className="px-2 py-0.5 rounded-md bg-red-50/80 text-red-700 border border-red-100 text-[11px] font-medium"
                      >
                        {h}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => downloadTextFile(doc.content, doc.fileName, 'text/plain;charset=utf-8')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  下载脱敏原件
                </button>
                <button
                  type="button"
                  onClick={() => onLoadSample(doc, true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
                >
                  一键载入审阅
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 异常文档稳定性压力测试实验室 */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-amber-600" />
              异常文档稳定性压力测试实验室
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              模拟真实业务中常见的扫描件 OCR 断字乱排版、误传非合同文件、极短残缺片段与二进制乱码损坏场景，验证智能体零崩溃、自动清洗与安全阻断能力。
            </p>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            鲁棒性前置体检流水线已激活
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {EDGE_CASE_SAMPLES.map((doc) => (
            <article
              key={doc.id}
              className="rounded-2xl bg-white border border-amber-200/80 p-5 shadow-xs flex flex-col justify-between hover:border-amber-400 transition"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                    <AlertTriangle className="w-3 h-3" />
                    {doc.docTypeBadge}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">{doc.content.length} 字符</span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 mt-2.5">{doc.title}</h3>
                <p className="text-xs text-slate-600 leading-relaxed mt-1.5">{doc.summary}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {doc.highlights.map((h) => (
                    <span
                      key={h}
                      className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                    >
                      ✓ {h}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => downloadTextFile(doc.content, doc.fileName, 'text/plain;charset=utf-8')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  下载测试文件
                </button>
                <button
                  type="button"
                  onClick={() => onLoadSample(doc, false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                >
                  立即执行异常压测
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
};
