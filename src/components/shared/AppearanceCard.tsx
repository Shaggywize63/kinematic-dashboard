'use client';
/**
 * My account → Appearance. One job now: give the guided tour a home it can be found in later.
 *
 * The tour's own closing line sends people here, and the announcement email's link
 * (?tour=new-design) is the same entry point — so a person who dismissed the tour on day one is not
 * left with no way back to it. Styled with the raw CSS variables the rest of this page uses rather
 * than the `T` tokens, so it reads as part of the page it sits on.
 *
 * There is no Classic ⇄ New switch any more: every account is on the one design, so the card
 * describes it rather than offering a choice.
 */
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { TOUR_QUERY_KEY, TOUR_QUERY_VALUE } from '../../lib/newDesignTour';

export default function AppearanceCard() {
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
        Kinematic&apos;s interface — movable tiles, the Aurora charts and the designed icon set. The tour
        walks through what each part does.
      </p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
        <Link href={`/dashboard?${TOUR_QUERY_KEY}=${TOUR_QUERY_VALUE}`} data-testid="appearance-take-tour" style={btn}>
          <Sparkles size={15} strokeWidth={1.7} /> Take the tour of the new design
        </Link>
      </div>
    </div>
  );
}
