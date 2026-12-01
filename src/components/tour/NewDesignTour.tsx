'use client';
/**
 * The guided tour of the new design: a spotlight over the real control, with a card that explains it.
 *
 * WHAT THIS DRAWS, and why that way. The dimming is ONE element — a transparent box the size of the
 * anchor with a 9999px box-shadow — rather than four panels around it or an SVG mask. Four panels
 * have to agree with each other on every scroll, and drifted apart by a pixel at some zoom levels;
 * the single shadow cannot. A separate full-screen catcher sits UNDER the hole and swallows clicks,
 * so the page behind cannot be operated by accident while the tour is up, and the highlighted
 * control still looks live because the hole itself takes no pointer events.
 *
 * IT IS RENDERED IN A PORTAL ON document.body, and that is load-bearing rather than tidy-minded.
 * `position: fixed` is resolved against the viewport ONLY while no ancestor has a transform, filter,
 * backdrop-filter, perspective, contain or will-change; any one of those silently makes that element
 * the containing block instead. The Aurora theme puts backdrop-filter on glass surfaces, so an
 * overlay left inside the dashboard tree can be positioned against a panel — and then arithmetic
 * that clamps to the window is measuring one box while the browser lays out against another, which
 * is how a card ends up hanging off the right of the screen. On document.body there is no ancestor
 * left to do it.
 *
 * The clamp also measures with documentElement.clientWidth, not window.innerWidth: innerWidth counts
 * the scrollbar, so it reports a viewport a dozen or so pixels wider than the part you can see.
 *
 * The anchor is re-measured on scroll, on resize and whenever the element itself changes size (the
 * sidebar collapses, a tile board re-lays out), because a spotlight one pixel out of place looks
 * broken in a way a missing one does not.
 *
 * Which steps a person gets, and how a step is placed when its control is not on the page, is
 * decided in lib/newDesignTour.ts — pure, and tested in Node.
 *
 * Nothing here writes the "seen" flag: the dashboard layout owns that, so the tour can also be
 * replayed on demand (My account, or ?tour=new-design) without un-seeing it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from 'lucide-react';
import BrandLogo from '../shared/BrandLogo';
import { T, useIsCompact } from '../ui';
import { useNewDesign } from '../../lib/useNewDesign';
import { keepPlace, placeStep, tourSteps, type TourPlacement, type TourStep } from '../../lib/newDesignTour';

interface Rect { top: number; left: number; width: number; height: number }

const CARD_W = 356;
const GAP = 14;          // between the spotlight ring and the card
const PAD = 8;           // the ring sits this far outside the element
const EDGE = 12;         // the card never comes closer than this to a screen edge

/** The anchor's viewport rect, padded, or null when it is not on the page (or is hidden). */
function measure(selector?: string): Rect | null {
  if (!selector || typeof document === 'undefined') return null;
  let el: Element | null = null;
  try { el = document.querySelector(selector); } catch { return null; }
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;   // rendered but hidden: treat as absent
  return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
}

/**
 * Where the card goes. It starts on the side the step asked for, flips to the opposite side when
 * there is no room there, and is then clamped inside the viewport — so a card is never half off
 * screen and never covers the thing it is pointing at.
 */
function cardPosition(rect: Rect | null, placement: TourPlacement, vw: number, vh: number, cardH: number): { top: number; left: number } {
  const w = Math.min(CARD_W, vw - EDGE * 2);
  if (!rect || placement === 'center') {
    return { top: Math.max(EDGE, (vh - cardH) / 2), left: Math.max(EDGE, (vw - w) / 2) };
  }
  const below = vh - (rect.top + rect.height);
  const right = vw - (rect.left + rect.width);
  const centre = rect.left + rect.width / 2;
  let place = placement;
  if (place === 'bottom' && below < cardH + GAP && rect.top > cardH + GAP) place = 'top';
  if (place === 'top' && rect.top < cardH + GAP && below > cardH + GAP) place = 'bottom';
  if (place === 'right' && right < w + GAP && rect.left > w + GAP) place = 'left';
  if (place === 'left' && rect.left < w + GAP && right > w + GAP) place = 'right';

  let top: number;
  let left: number;
  if (place === 'bottom' || place === 'top') {
    top = place === 'bottom' ? rect.top + rect.height + GAP : rect.top - cardH - GAP;
    /**
     * Centring on the anchor is right in the middle of the screen and wrong at either end: a control
     * in the header's right-hand cluster puts a centred card half off the screen, and the clamp then
     * drags it back to sit flush against the edge, which reads as a mistake even when it fits. So a
     * card edge is aligned with the anchor's edge in the outer thirds, and only centred in the middle.
     */
    left = centre > vw * 0.66 ? rect.left + rect.width - w
      : centre < vw * 0.34 ? rect.left
      : centre - w / 2;
  } else {
    left = place === 'right' ? rect.left + rect.width + GAP : rect.left - w - GAP;
    top = rect.top + rect.height / 2 - cardH / 2;
  }
  return {
    top: Math.min(Math.max(EDGE, top), Math.max(EDGE, vh - cardH - EDGE)),
    left: Math.min(Math.max(EDGE, left), Math.max(EDGE, vw - w - EDGE)),
  };
}

export default function NewDesignTour({ onClose }: { onClose: () => void }) {
  const { enabled, setEnabled } = useNewDesign();
  const compact = useIsCompact(900);
  const [steps, setSteps] = useState<TourStep[]>(() => tourSteps({ isNew: enabled, compact }));
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ w: 1280, h: 800 });
  const [cardH, setCardH] = useState(220);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const step = steps[Math.min(index, steps.length - 1)];
  const { spotlight, placement } = placeStep(step ?? { id: '', eyebrow: '', title: '', body: '', placement: 'center' }, !!rect);

  /**
   * The list depends on the design being on, and one step's own button turns it on — so when it
   * flips, rebuild the list and keep the reader where they were (by id, then by position).
   */
  useEffect(() => {
    setSteps((prev) => {
      const next = tourSteps({ isNew: enabled, compact });
      const currentId = prev[Math.min(index, prev.length - 1)]?.id ?? '';
      const landed = keepPlace(next, currentId, index);
      if (landed !== index) setIndex(landed);
      return next;
    });
    // `index` is deliberately not a dependency: this runs when the DESIGN or the viewport class
    // changes, and reads the current index to keep the reader's place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, compact]);

  // Measure the anchor, and keep measuring while anything moves under us.
  const remeasure = useCallback(() => {
    setRect(measure(step?.anchor));
    // clientWidth, not innerWidth: innerWidth counts the scrollbar, so clamping to it leaves the
    // card's last dozen pixels underneath it.
    if (typeof document !== 'undefined') {
      const el = document.documentElement;
      setViewport({ w: el.clientWidth, h: el.clientHeight });
    }
  }, [step?.anchor]);

  useLayoutEffect(() => {
    remeasure();
    // Bring the control into view before pointing at it — on a long page it can be scrolled away.
    if (step?.anchor && typeof document !== 'undefined') {
      try {
        document.querySelector(step.anchor)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } catch { /* a selector the browser dislikes is simply not spotlighted */ }
      // The scroll above moves the element, so measure again after it settles.
      const t = setTimeout(remeasure, 60);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [step?.anchor, remeasure]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    window.addEventListener('scroll', remeasure, { capture: true, passive: true });
    window.addEventListener('resize', remeasure);
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(remeasure);
      ro.observe(document.documentElement);
      try { const el = step?.anchor ? document.querySelector(step.anchor) : null; if (el) ro.observe(el); } catch { /* ignore */ }
    }
    return () => {
      window.removeEventListener('scroll', remeasure, { capture: true } as EventListenerOptions);
      window.removeEventListener('resize', remeasure);
      ro?.disconnect();
    };
  }, [remeasure, step?.anchor]);

  // The card's real height drives both its own clamping and the flip decision.
  useLayoutEffect(() => {
    const h = cardRef.current?.offsetHeight;
    if (h && Math.abs(h - cardH) > 1) setCardH(h);
  }, [step?.id, rect, viewport.w, cardH]);

  const last = index >= steps.length - 1;
  const next = useCallback(() => {
    if (last) { onClose(); return; }
    setIndex((i) => Math.min(i + 1, steps.length - 1));
  }, [last, onClose, steps.length]);
  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  // Escape leaves; the arrows walk the tour. Keyed on the window so it works wherever focus is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [next, back, onClose]);

  // Focus the card on each step so a screen reader announces it and the buttons are reachable.
  useEffect(() => { cardRef.current?.focus(); }, [step?.id]);

  // No step, or no document to portal into (the server render): draw nothing.
  if (!step || typeof document === 'undefined') { return null; }

  const pos = cardPosition(spotlight ? rect : null, placement, viewport.w, viewport.h, cardH);
  const scrim = 'rgba(10,14,26,0.62)';

  const btn = (primary: boolean): React.CSSProperties => ({
    fontFamily: T.heading, fontSize: 13, fontWeight: 700, borderRadius: T.radius.md,
    padding: '9px 14px', cursor: 'pointer', whiteSpace: 'nowrap',
    display: 'inline-flex', alignItems: 'center', gap: 6,
    background: primary ? T.red : 'none', color: primary ? '#fff' : T.dim,
    border: `1px solid ${primary ? T.red : T.border}`,
  });

  return createPortal(
    <div data-testid="new-design-tour" style={{ position: 'fixed', inset: 0, zIndex: 200 }}>
      {/* Click catcher. Under the hole, so the page cannot be operated while the tour is up. */}
      <div
        onClick={onClose}
        aria-hidden
        style={{ position: 'absolute', inset: 0, background: spotlight ? 'transparent' : scrim }}
      />

      {/* The spotlight: a hole the size of the control, dimming everything else with one shadow. */}
      {spotlight && rect && (
        <div
          data-testid="tour-spotlight"
          aria-hidden
          style={{
            position: 'fixed', top: rect.top, left: rect.left, width: rect.width, height: rect.height,
            borderRadius: 12, boxShadow: `0 0 0 9999px ${scrim}`, border: `2px solid ${T.red}`,
            pointerEvents: 'none', transition: 'top 120ms ease, left 120ms ease, width 120ms ease, height 120ms ease',
          }}
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${step.title} — step ${index + 1} of ${steps.length}`}
        tabIndex={-1}
        data-testid="tour-card"
        data-step={step.id}
        style={{
          position: 'fixed', top: pos.top, left: pos.left, width: Math.min(CARD_W, viewport.w - EDGE * 2),
          // Belt and braces for the measured width: whatever the arithmetic decides, the card can
          // never be wider than the screen, and a long word can never push it wider.
          maxWidth: `calc(100vw - ${EDGE * 2}px)`, boxSizing: 'border-box', overflowWrap: 'anywhere',
          background: T.card, border: `1px solid ${T.border}`, borderRadius: T.radius.lg,
          boxShadow: 'var(--shadow-pop)', padding: 16, outline: 'none',
        }}
      >
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          {step.id === 'welcome' ? <BrandLogo size={24} style={{ marginTop: 1, flexShrink: 0 }} />
            : <span aria-hidden style={{
              width: 26, height: 26, flexShrink: 0, borderRadius: 8, background: T.redWash,
              border: `1px solid ${T.border}`, display: 'grid', placeItems: 'center', color: T.red,
            }}><Sparkles size={14} strokeWidth={1.7} /></span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{
              fontFamily: T.mono, fontSize: 10, fontWeight: 600, letterSpacing: '0.12em',
              textTransform: 'uppercase', color: T.red, margin: '2px 0 4px',
            }}>{step.eyebrow}</p>
            <h2 style={{
              fontFamily: T.heading, fontSize: 16.5, fontWeight: 800, letterSpacing: '-0.3px',
              margin: 0, color: T.text, textWrap: 'balance',
            }}>{step.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close the tour" style={{
            background: 'none', border: 0, color: T.mute, cursor: 'pointer', padding: 3,
            margin: '-3px -3px 0 0', borderRadius: T.radius.sm, lineHeight: 0, flexShrink: 0,
          }}><X size={16} /></button>
        </div>

        <p style={{ margin: '9px 0 0', fontSize: 13.2, lineHeight: 1.55, color: T.dim }}>{step.body}</p>

        {step.action === 'enable-new' && (
          <button
            type="button"
            data-testid="tour-enable-new"
            onClick={() => setEnabled(true)}
            style={{ ...btn(true), marginTop: 12, width: '100%', justifyContent: 'center' }}
          >
            <Check size={15} strokeWidth={2.2} /> Turn on the new design
          </button>
        )}

        <div style={{
          marginTop: 14, paddingTop: 12, borderTop: `1px solid ${T.border}`,
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
        }}>
          <span data-testid="tour-progress" style={{ fontFamily: T.mono, fontSize: 11, color: T.mute, marginRight: 'auto' }}>
            {index + 1} / {steps.length}
          </span>
          {/* Back carries no aria-label: the visible word IS its accessible name, so what a screen
              reader says and what the page shows cannot drift apart. */}
          {index > 0 && (
            <button type="button" data-testid="tour-back" onClick={back} style={btn(false)}>
              <ArrowLeft size={14} strokeWidth={2} /> Back
            </button>
          )}
          <button type="button" data-testid="tour-next" onClick={next} style={btn(true)}>
            {last ? 'Done' : <>Next <ArrowRight size={14} strokeWidth={2} /></>}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
