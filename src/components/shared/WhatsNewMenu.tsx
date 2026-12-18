'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, X } from 'lucide-react';
import { T } from '../ui';
import {
  formatEntryDate,
  markSectionSeen,
  markWhatsNewOpened,
  unseenCount,
  whatsNewFeed,
  type WhatsNewItem,
} from '../../lib/whatsNew';

/**
 * "What's new" in the header: the running list of what changed, newest first, across every module.
 *
 * NOT the same thing as components/crm/analytics/WhatsNewPanel.tsx, which is a static changelog for
 * Lead Management pinned to the top of the CRM dashboard. That one answers "what changed in this
 * module"; this one answers "what changed anywhere", and is driven by the same registry as the nav
 * badges — so the two never disagree about what shipped. Their test ids are kept apart deliberately
 * (`whats-new-panel` is theirs, `whats-new-menu` is this one): both can be on screen at once, and a
 * shared id would make either spec match two elements.
 *
 * WHY IT EXISTS. The only announcement surface used to be the per-section "New" badge, which expires
 * after 15 days. That is right for a nudge and wrong as the whole answer: when the last badge aged out
 * the product could not tell anyone what had shipped, which is exactly what happened through December
 * while HRMS, the Calls page and the WhatsApp quick update all went live unannounced.
 *
 * The dot counts entries this browser has not seen since it last opened the panel. Someone who has
 * never opened it is shown the last 30 days rather than all of history, so a first sign-in does not
 * greet them with "25".
 *
 * Opening a row navigates to that section and marks it seen, so the row's own badge clears too — the
 * two surfaces share one registry (lib/whatsNew.ts) and must not disagree about what counts as read.
 */
export default function WhatsNewMenu() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const [mounted, setMounted] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // After mount only: localStorage is invisible to the server, and reading it during render would
  // make the first client paint disagree with the server's.
  useEffect(() => { setMounted(true); setUnseen(unseenCount()); }, []);

  // Close on an outside click or Escape, like every other header popover.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) { markWhatsNewOpened(); setUnseen(0); }
  };

  const go = (item: WhatsNewItem) => {
    markSectionSeen(item.href);
    setOpen(false);
    router.push(item.href);
  };

  const feed = whatsNewFeed();

  return (
    <div ref={wrapRef} style={{ position: 'relative', flexShrink: 0 }}>
      <button
        type="button"
        data-testid="whats-new-trigger"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={mounted && unseen > 0 ? `What's new — ${unseen} since you last looked` : "What's new"}
        title="What's new"
        style={{
          position: 'relative', height: 30, width: 30, display: 'inline-flex', alignItems: 'center',
          justifyContent: 'center', background: 'transparent', border: `1px solid ${T.border}`,
          borderRadius: 999, color: T.dim, cursor: 'pointer', padding: 0, fontFamily: 'inherit',
        }}
      >
        <Sparkles size={15} strokeWidth={1.8} />
        {mounted && unseen > 0 && (
          <span
            data-testid="whats-new-unread"
            aria-hidden
            style={{
              position: 'absolute', top: 2, right: 2, minWidth: 8, height: 8, borderRadius: 999,
              background: T.red, boxShadow: `0 0 0 2px ${T.card}`,
            }}
          />
        )}
      </button>

      {open && (
        <div
          data-testid="whats-new-menu"
          role="dialog"
          aria-label="What's new"
          style={{
            position: 'absolute', top: 38, right: 0, width: 330, maxHeight: 420, overflowY: 'auto',
            background: T.card, border: `1px solid ${T.border}`, borderRadius: 12,
            boxShadow: '0 12px 32px rgba(10, 14, 26, 0.18)', zIndex: 60, padding: 6,
          }}
        >
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '8px 8px 6px', position: 'sticky', top: -6, background: T.card,
          }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: T.text }}>What&apos;s new</span>
            <button
              type="button" onClick={() => setOpen(false)} aria-label="Close"
              style={{ background: 'none', border: 0, color: T.mute, cursor: 'pointer', padding: 2, lineHeight: 0 }}
            ><X size={14} /></button>
          </div>

          {feed.map((item) => (
            <button
              key={item.href}
              type="button"
              data-testid="whats-new-entry"
              onClick={() => go(item)}
              style={{
                display: 'block', width: '100%', textAlign: 'left', background: 'transparent',
                border: 0, borderRadius: 8, padding: '8px 8px 9px', cursor: 'pointer',
                fontFamily: 'inherit', color: T.text,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 650 }}>{item.label}</span>
                <span style={{ marginLeft: 'auto', fontSize: 10.5, color: T.mute, whiteSpace: 'nowrap' }}>
                  {formatEntryDate(item.since)}
                </span>
              </div>
              <div style={{ fontSize: 11.5, lineHeight: 1.45, color: T.dim, marginTop: 2 }}>{item.note}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
