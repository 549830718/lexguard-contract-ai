import React from 'react';
import { CORE_FIVE_CATEGORIES } from '../engine/stanceProfiles';
import type { CategoryScoreSummary, ReviewReport } from '../engine/types';

interface RadarProps {
  summaries: CategoryScoreSummary[];
}

export const RiskRadarChart: React.FC<RadarProps> = ({ summaries }) => {
  const core = CORE_FIVE_CATEGORIES.map(
    (cat) => summaries.find((s) => s.category === cat) || { category: cat, label: cat, riskIndex: 0, safetyScore: 100, highCount: 0, mediumCount: 0, lowCount: 0, missingCount: 0 },
  );

  const cx = 135;
  const cy = 114;
  const maxR = 76;
  const rings = [0.25, 0.5, 0.75, 1];
  const n = core.length;

  const pointAt = (idx: number, ratio: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
    return {
      x: cx + Math.cos(angle) * maxR * ratio,
      y: cy + Math.sin(angle) * maxR * ratio,
    };
  };

  const riskPoly = core
    .map((item, i) => {
      const ratio = Math.max(0.1, item.riskIndex / 100);
      const p = pointAt(i, ratio);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox="0 0 270 225" className="w-full h-[205px] select-none" role="img" aria-label="五大核心风险维度雷达图">
      <defs>
        <linearGradient id="riskFill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#EF4444" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.18" />
        </linearGradient>
      </defs>

      {/* 背景网格 */}
      {rings.map((r) => {
        const pts = core.map((_, i) => {
          const p = pointAt(i, r);
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        }).join(' ');
        return (
          <polygon
            key={r}
            points={pts}
            fill={r === 1 ? '#F8FAFC' : 'none'}
            stroke="#E2E8F0"
            strokeWidth={r === 1 ? 1.2 : 0.9}
          />
        );
      })}

      {/* 轴线 */}
      {core.map((_, i) => {
        const p = pointAt(i, 1);
        return <line key={i} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="#E2E8F0" strokeWidth="1" />;
      })}

      {/* 风险面积多边形 */}
      <polygon points={riskPoly} fill="url(#riskFill)" stroke="#DC2626" strokeWidth="2" strokeLinejoin="round" />

      {/* 顶点数据点与中文标签 */}
      {core.map((item, i) => {
        const ratio = Math.max(0.1, item.riskIndex / 100);
        const dot = pointAt(i, ratio);
        const lbl = pointAt(i, 1.24);
        const anchor = Math.abs(lbl.x - cx) < 10 ? 'middle' : lbl.x > cx ? 'start' : 'end';
        const dy = i === 0 ? -2 : 4;
        return (
          <g key={item.category}>
            <circle cx={dot.x} cy={dot.y} r="3.8" fill="#DC2626" stroke="#FFFFFF" strokeWidth="1.6" />
            <text
              x={lbl.x}
              y={lbl.y + dy}
              textAnchor={anchor}
              className="fill-slate-700 text-[11px] font-semibold"
            >
              {item.label}
            </text>
            <text
              x={lbl.x}
              y={lbl.y + dy + 13}
              textAnchor={anchor}
              className={`text-[10px] font-medium ${item.riskIndex >= 55 ? 'fill-red-600' : item.riskIndex >= 25 ? 'fill-amber-600' : 'fill-emerald-600'}`}
            >
              风险度 {item.riskIndex}%
            </text>
          </g>
        );
      })}
    </svg>
  );
};

interface ScoreGaugeProps {
  score: number;
  level: ReviewReport['overallRiskLevel'];
}

export const ScoreGauge: React.FC<ScoreGaugeProps> = ({ score, level }) => {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference * (1 - clamped / 100);

  const strokeColor =
    level === 'critical'
      ? '#DC2626'
      : level === 'high'
        ? '#EA580C'
        : level === 'medium'
          ? '#D97706'
          : '#059669';

  return (
    <div className="relative w-28 h-28 flex items-center justify-center shrink-0">
      <svg className="w-28 h-28 -rotate-90" viewBox="0 0 104 104">
        <circle cx="52" cy="52" r={radius} fill="none" stroke="#E2E8F0" strokeWidth="9" />
        <circle
          cx="52"
          cy="52"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 0.55s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.3s ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-bold tracking-tight text-slate-900">{score}</span>
        <span className="text-[11px] font-medium text-slate-500">安全评分</span>
      </div>
    </div>
  );
};
