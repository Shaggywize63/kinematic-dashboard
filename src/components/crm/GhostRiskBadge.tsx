'use client';
import React from 'react';
import { Ghost } from 'lucide-react';

// Module 3 (cold-lead/ghosting prediction): ghost_risk_score is kept fresh by
// a periodic backend sweep (coldLeadRisk.service.ts) and is already sortable
// on the leads list (`sort=ghost_risk`), but had no visible badge anywhere —
// this is that badge. Null/low scores render nothing so a healthy lead's
// row/card isn't cluttered.
const RISK_THRESHOLD = 50;

function riskColor(score: number): string {
  if (score >= 75) return '#E01E2C';
  if (score >= RISK_THRESHOLD) return '#F7B538';
  return 'var(--text-dim)';
}

export default function GhostRiskBadge({
  score, reason, size = 'md',
}: {
  score?: number | null;
  reason?: string | null;
  size?: 'sm' | 'md';
}) {
  if (score == null || score < RISK_THRESHOLD) return null;
  const color = riskColor(score);
  const small = size === 'sm';
  return (
    <span
      title={reason ? `Ghost risk: ${reason}` : `Ghost risk score ${Math.round(score)}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: small ? '1px 6px' : '2px 8px',
        borderRadius: 999,
        fontSize: small ? 10.5 : 11,
        fontWeight: 800,
        background: `${color}1A`,
        color,
        border: `1px solid ${color}40`,
        whiteSpace: 'nowrap',
      }}
    >
      <Ghost size={small ? 11 : 12} strokeWidth={2.2} />
      <span style={{ fontWeight: 700 }}>{Math.round(score)}</span>
    </span>
  );
}
