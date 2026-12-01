'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, Sparkles, Star, Ticket, X } from 'lucide-react';
import BrandLogo from '../shared/BrandLogo';
import { T, useIsCompact } from '../ui';

/**
 * The one-time popup that introduces Help & Support.
 *
 * Not built on `crm/shared/Modal`: that one takes a plain string title and a single dim icon, and this
 * header is a composition — brand mark, mono eyebrow, the Beta pill beside the name. The scrim, radius,
 * Escape handling and scroll lock are kept identical to it so the popup still feels native.
 *
 * Who sees it and when is decided by the dashboard layout; this component only renders and reports a
 * dismissal. Every way out (the X, the backdrop, Escape, "Maybe later", the button) calls `onClose`,
 * which is what marks it seen — so no route out of here leaves it to pop up again tomorrow.
 */
export default function SupportIntroModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const narrow = useIsCompact(640);

  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onEscape);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onEscape); document.body.style.overflow = ''; };
  }, [onClose]);

  const open = () => { onClose(); router.push('/dashboard/support'); };

  const eyebrow: React.CSSProperties = {
    fontFamily: T.mono, fontSize: 10.5, fontWeight: 600, letterSpacing: '0.13em',
    textTransform: 'uppercase', color: T.red, margin: '0 0 7px',
  };

  const features: Array<{ icon: typeof Ticket; title: string; body: React.ReactNode }> = [
    {
      icon: Ticket,
      title: 'Raise a ticket in a minute',
      body: <>Say what it is, where you saw it — web, Android, iOS — and drop in a screenshot. You get a
        reference like <code style={codeStyle}>KM-5007</code> to quote back to us.</>,
    },
    {
      icon: Bell,
      title: 'Follow it without chasing us',
      body: <>Every status change and every reply reaches you by email and as a notification — triaged,
        in progress, fix ready, resolved.</>,
    },
    {
      icon: Sparkles,
      title: 'Or just ask KINI',
      body: <>&ldquo;What&rsquo;s the status of KM-5007?&rdquo; &middot; &ldquo;Has anyone else reported
        this?&rdquo; — KINI answers from your own tickets, and can raise one for you.</>,
    },
    {
      icon: Star,
      title: 'Tell us how we did',
      body: <>When a ticket is resolved, rate it out of five and say why. We read every one of them.</>,
    },
  ];

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(10,14,26,0.55)', zIndex: 120,
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        padding: narrow ? '18px 12px' : '40px 20px', overflowY: 'auto',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Help and Support is here"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: T.card, border: `1px solid ${T.border}`, borderRadius: T.radius.lg,
          width: '100%', maxWidth: 560, boxShadow: 'var(--shadow-pop)', overflow: 'hidden',
        }}
      >
        {/* Header: mark, eyebrow, name + Beta, and the close button. */}
        <div style={{ padding: narrow ? '16px 16px 0' : '20px 22px 0', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <BrandLogo size={26} style={{ marginTop: 2 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={eyebrow}>New in Kinematic</p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
              <h2 style={{
                fontFamily: T.heading, fontSize: narrow ? 19 : 21, fontWeight: 800,
                letterSpacing: '-0.5px', margin: 0, color: T.text,
              }}>Help &amp; Support</h2>
              <span style={{
                fontFamily: T.mono, fontSize: 10, fontWeight: 600, letterSpacing: '0.09em',
                textTransform: 'uppercase', color: T.red, background: T.redWash,
                border: `1px solid ${T.red}`, borderRadius: T.radius.sm, padding: '2px 7px',
              }}>Beta</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              background: 'none', border: 0, color: T.mute, cursor: 'pointer', padding: 4,
              margin: '-4px -4px 0 0', borderRadius: T.radius.sm, lineHeight: 0, flexShrink: 0,
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* KINI opens it, as on every other Kinematic introduction. */}
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: narrow ? '14px 16px 0' : '16px 22px 0' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/email/kini.png" alt="KINI, the Kinematic robot" width={56} height={56}
            style={{ width: 56, height: 56, flexShrink: 0, objectFit: 'contain' }} />
          <div style={{
            background: T.panel, border: `1px solid ${T.border}`, borderRadius: '4px 14px 14px 14px',
            padding: '11px 14px', fontSize: 13.5, lineHeight: 1.5, color: T.text, minWidth: 0,
          }}>
            Something not working, or something you wish it did? <strong style={{ fontWeight: 650 }}>Tell us
            here.</strong> I&rsquo;ll keep you posted on email and in the app — no need to chase anyone.
          </div>
        </div>

        <ul style={{
          listStyle: 'none', margin: 0, padding: narrow ? '16px 16px 0' : '18px 22px 0',
          display: 'flex', flexDirection: 'column', gap: 13,
        }}>
          {features.map(({ icon: Icon, title, body }) => (
            <li key={title} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <span style={{
                width: 30, height: 30, flexShrink: 0, borderRadius: 9, background: T.panel,
                border: `1px solid ${T.border}`, display: 'grid', placeItems: 'center', color: T.text,
              }}>
                <Icon size={16} strokeWidth={1.6} />
              </span>
              <div style={{ minWidth: 0 }}>
                <h3 style={{ fontFamily: T.heading, fontSize: 14, fontWeight: 700, margin: '1px 0 2px', color: T.text }}>{title}</h3>
                <p style={{ margin: 0, fontSize: 12.8, lineHeight: 1.5, color: T.dim }}>{body}</p>
              </div>
            </li>
          ))}
        </ul>

        <p style={{
          margin: narrow ? '16px 16px 0' : '17px 22px 0', padding: '10px 13px', borderRadius: T.radius.md,
          background: T.redWash, border: `1px solid ${T.border}`, borderLeft: `3px solid ${T.red}`,
          fontSize: 12.6, lineHeight: 1.5, color: T.text,
        }}>
          <strong style={{ fontWeight: 650 }}>Support is in beta.</strong> Raise tickets as normal — they
          reach the same team and are worked the same way. You&rsquo;ll find it any time under{' '}
          <strong style={{ fontWeight: 650 }}>Support → Help &amp; Support</strong>.
        </p>

        <div style={{
          marginTop: 20, padding: narrow ? '12px 16px' : '14px 22px', borderTop: `1px solid ${T.border}`,
          background: T.panel, display: 'flex', gap: 10, alignItems: 'center',
          justifyContent: narrow ? 'stretch' : 'flex-end', flexWrap: 'wrap',
        }}>
          <span style={{ marginRight: narrow ? 0 : 'auto', fontSize: 11.5, color: T.mute, width: narrow ? '100%' : 'auto' }}>
            Shown once · dismiss and it won&rsquo;t come back
          </span>
          <button type="button" onClick={onClose} style={{
            fontFamily: T.heading, fontSize: 13.5, fontWeight: 700, borderRadius: T.radius.md,
            padding: '10px 18px', cursor: 'pointer', background: 'none', color: T.dim,
            border: `1px solid ${T.border}`, flex: narrow ? 1 : undefined, whiteSpace: 'nowrap',
          }}>Maybe later</button>
          <button type="button" onClick={open} style={{
            fontFamily: T.heading, fontSize: 13.5, fontWeight: 700, borderRadius: T.radius.md,
            padding: '10px 18px', cursor: 'pointer', background: T.red, color: '#fff',
            border: `1px solid ${T.red}`, flex: narrow ? 1 : undefined, whiteSpace: 'nowrap',
          }}>Open Help &amp; Support</button>
        </div>
      </div>
    </div>
  );
}

const codeStyle: React.CSSProperties = {
  fontFamily: T.mono, fontSize: '0.86em', background: T.panel,
  border: `1px solid ${T.border}`, borderRadius: 4, padding: '0 4px', color: T.text,
};
