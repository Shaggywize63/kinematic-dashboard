'use client';
/**
 * My account → Appearance. Two jobs: say which design this account is on, and give the guided tour a
 * home it can be found in later.
 *
 * The tour's own closing line sends people here, and the announcement email's link
 * (?tour=new-design) is the same entry point — so a person who dismissed the tour on day one is not
 * left with no way back to it. Styled with the raw CSS variables the rest of this page uses rather
 * than the `T` tokens, so it reads as part of the page it sits on.
 *
 * The whole card is hidden when the new design is not available to the account, because then there
 * is no choice to describe and no tour worth running (see lib/newDesign.ts).
 */
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { TOUR_QUERY_KEY, TOUR_QUERY_VALUE } from '../../lib/newDesignTour';
import { useNewDesign } from '../../lib/useNewDesign';

export default function AppearanceCard() {
  const { available, enabled, setEnabled } = useNewDesign();
  if (!available) return null;

  const btn: React.CSSProperties = {
    background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)',
    padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer',
    display: 'inline-flex', alignItems: 'center', gap: 7, textDecoration: 'none', fontFamily: 'inherit',
  };

  return (
    <div data-testid="appearance-card" style={{
      background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14,
      padding: 22, marginTop: 18,
    }}>
      <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--text)' }}>Appearance</div>
      <p style={{ margin: '6px 0 0', fontSize: 13, lineHeight: 1.55, color: 'var(--text-dim)' }}>
        You are on the <strong style={{ color: 'var(--text)' }}>{enabled ? 'new' : 'classic'}</strong> design.
        The Classic ⇄ New switch is in the header on a computer; your choice is remembered on this
        browser and changes nothing about your data.
      </p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
        <Link href={`/dashboard?${TOUR_QUERY_KEY}=${TOUR_QUERY_VALUE}`} data-testid="appearance-take-tour" style={btn}>
          <Sparkles size={15} strokeWidth={1.7} /> Take the tour of the new design
        </Link>
        <button type="button" data-testid="appearance-switch" onClick={() => setEnabled(!enabled)} style={{ ...btn, background: 'transparent', color: 'var(--text-dim)' }}>
          {enabled ? 'Switch to Classic' : 'Switch to the new design'}
        </button>
      </div>
    </div>
  );
}
