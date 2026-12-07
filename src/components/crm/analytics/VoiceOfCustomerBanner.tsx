'use client';
import { useEffect, useState } from 'react';
import { MessageSquareQuote, Minus, RefreshCw, Sparkles, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import { crmAi } from '../../../lib/crmApi';
import type { VocTheme } from '../../../types/crm';
import { Button, Card, Eyebrow, T } from '../../ui';

const SENTIMENT_COLOR: Record<VocTheme['sentiment'], string> = { positive: T.ok, negative: T.red, neutral: T.dim };
const TREND_ICON: Record<VocTheme['trend'], LucideIcon> = { up: TrendingUp, down: TrendingDown, flat: Minus, new: Sparkles };
const TREND_LABEL: Record<VocTheme['trend'], string> = { up: 'Rising', down: 'Falling', flat: 'Steady', new: 'New' };

/**
 * Module 9 (voice-of-customer trend mining). Like PipelineAnomalyBanner,
 * this is org-wide rather than tied to one lead — it reads the latest
 * period a backend sweep (see voiceOfCustomer.service.ts) wrote into
 * crm_voc_themes. Unlike that banner, this is a pure insights feed, not an
 * alert: there's no acknowledge state, so it never hides itself just
 * because things look fine — "no themes yet" is itself worth showing, with
 * a way to kick off the first sweep on demand.
 */
export default function VoiceOfCustomerBanner() {
  const [themes, setThemes] = useState<VocTheme[] | null>(null);
  const [checking, setChecking] = useState(false);

  const load = () => {
    crmAi.listVoiceOfCustomerThemes().then((r) => setThemes(r.data || [])).catch(() => setThemes([]));
  };
  useEffect(() => { load(); }, []);

  const checkNow = async () => {
    setChecking(true);
    try {
      const r = await crmAi.checkVoiceOfCustomerThemesNow();
      setThemes(r.data.themes || []);
    } catch {
      load();
    } finally {
      setChecking(false);
    }
  };

  if (themes === null) return null;

  const sorted = [...themes].sort((a, b) => b.mention_count - a.mention_count);

  return (
    <Card padding={16}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <Eyebrow style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <MessageSquareQuote aria-hidden size={13} style={{ color: T.info }} />
          Voice of customer{sorted.length ? ` · ${sorted.length}` : ''}
        </Eyebrow>
        <Button size="sm" variant="secondary" onClick={checkNow} disabled={checking} icon={<RefreshCw size={13} />}>
          {checking ? 'Checking…' : 'Check now'}
        </Button>
      </div>
      {sorted.length === 0 ? (
        <div style={{ fontSize: 13, color: T.dim, lineHeight: 1.5 }}>
          No themes yet — the periodic sweep hasn&rsquo;t found enough recent customer feedback (calls, WhatsApp, notes) to summarize, or hasn&rsquo;t run yet. Try &ldquo;Check now&rdquo; once there&rsquo;s some activity logged.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {sorted.map((theme) => {
            const TrendIcon = TREND_ICON[theme.trend];
            return (
              <div key={theme.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--s1)', border: '1px solid var(--border)' }}>
                <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: SENTIMENT_COLOR[theme.sentiment], flexShrink: 0, marginTop: 6 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: T.text }}>{theme.label}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, color: T.dim }}>
                      <TrendIcon aria-hidden size={12} />
                      {TREND_LABEL[theme.trend]}
                    </span>
                    <span style={{ fontSize: 11, color: T.dim }}>{theme.mention_count} mentions</span>
                  </div>
                  <div style={{ fontSize: 13, color: T.text, lineHeight: 1.45, marginTop: 2 }}>{theme.description}</div>
                  {theme.sample_quotes.length > 0 && (
                    <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {theme.sample_quotes.map((q, i) => (
                        <div key={i} style={{ fontSize: 12, color: T.dim, fontStyle: 'italic' }}>&ldquo;{q}&rdquo;</div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
