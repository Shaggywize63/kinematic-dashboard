'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * KINI, animated.
 *
 * This is the real mascot artwork (public/email/kini.png) — never a redraw. Everything it does is a
 * transform on that one image:
 *
 *   idle   a slow float, with a blink
 *   think  a tilt, pings off the antenna, and three discs in orbit — the brand mark's own kinematic
 *          chain (one red, two ink), so the loader reads as Kinematic and not a generic spinner
 *   cheer  three quick hops, for when something lands
 *   nod    one small nod, to acknowledge a choice
 *
 * The blink needs no second pose: two lids in the exact cream of KINI's face (#F5F0EA, sampled from the
 * PNG) sit over the eyes and close for a few frames.
 *
 * Keyframes are injected here, as LogoSpinner does, so the component works wherever it is dropped; all of
 * it stands still under prefers-reduced-motion.
 */
export type KiniMood = 'idle' | 'think' | 'cheer' | 'nod';

const CSS = `
@keyframes kiniFloat { 0%,100% { transform: translateY(0) rotate(-1.5deg) } 50% { transform: translateY(-8px) rotate(1.5deg) } }
@keyframes kiniShadow { 0%,100% { transform: scaleX(1); opacity: .9 } 50% { transform: scaleX(.8); opacity: .55 } }
@keyframes kiniBlink { 0%,92%,100% { transform: scaleY(0) } 95%,97% { transform: scaleY(1) } }
@keyframes kiniThink { 0%,100% { transform: rotate(-5deg) } 50% { transform: rotate(5deg) translateY(-4px) } }
@keyframes kiniPing { 0% { transform: scale(1); opacity: .8 } 100% { transform: scale(3.4); opacity: 0 } }
@keyframes kiniSpin { to { transform: rotate(360deg) } }
@keyframes kiniCheer { 0%,100% { transform: translateY(0) scale(1) } 40% { transform: translateY(-22px) scale(1.07,.95) rotate(-7deg) } 70% { transform: translateY(0) scale(.96,1.05) } }
@keyframes kiniNod { 0%,100% { transform: rotate(0) } 35% { transform: rotate(7deg) translateY(3px) } 70% { transform: rotate(-4deg) } }
@keyframes kiniCaret { 50% { opacity: 0 } }
@keyframes kiniEnter { from { opacity: 0; transform: translateY(14px) } to { opacity: 1; transform: translateY(0) } }
@keyframes kiniPop { from { opacity: 0; transform: scale(.7) } to { opacity: 1; transform: scale(1) } }
@keyframes kiniHop { 0%,60%,100% { transform: translateY(0) } 30% { transform: translateY(-8px) } }
@keyframes kiniShimmer { from { background-position: 100% 0 } to { background-position: -100% 0 } }
@keyframes kiniFall { to { transform: translateY(620px) rotate(720deg); opacity: .2 } }
.kini-idle { animation: kiniFloat 3.6s ease-in-out infinite }
.kini-think { animation: kiniThink 1.5s ease-in-out infinite }
.kini-cheer { animation: kiniCheer .62s cubic-bezier(.3,1.6,.5,1) 3 }
.kini-nod { animation: kiniNod .5s ease 1 }
.kini-lid { animation: kiniBlink 4.4s infinite }
.kini-enter { animation: kiniEnter .42s cubic-bezier(.2,.8,.2,1) both }
.kini-pop { animation: kiniPop .4s cubic-bezier(.3,1.6,.5,1) both }
@media (prefers-reduced-motion: reduce) {
  .kini-idle, .kini-think, .kini-cheer, .kini-nod, .kini-lid, .kini-enter, .kini-pop, .kini-orbit, .kini-ping, .kini-dot, .kini-shimmer, .kini-confetti i { animation: none !important }
}
`;

export function KiniStyles() {
  return <style>{CSS}</style>;
}

export default function Kini({ mood = 'idle', size = 132 }: { mood?: KiniMood; size?: number }) {
  const orbit = size * 0.58;
  const lid: React.CSSProperties = {
    position: 'absolute', zIndex: 2, top: '49.7%', width: '12.6%', height: '15.4%', background: '#F5F0EA',
    borderRadius: '46%', transform: 'scaleY(0)', transformOrigin: 'top',
  };
  return (
    <div className={`kini-${mood}`} data-kini-mood={mood} style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      {mood === 'think' && (
        <span className="kini-orbit" aria-hidden style={{ position: 'absolute', inset: 0, animation: 'kiniSpin 2.2s linear infinite' }}>
          {[[0, -orbit, 'var(--red)'], [orbit * 0.87, orbit * 0.5, 'var(--text)'], [-orbit * 0.87, orbit * 0.5, 'var(--text)']].map(([x, y, color], i) => (
            <i key={i} style={{
              position: 'absolute', top: '50%', left: '50%', width: 9, height: 9, margin: -4.5, borderRadius: '50%',
              background: color as string, transform: `translate(${x}px, ${y}px)`,
            }} />
          ))}
        </span>
      )}
      {mood === 'think' && [0, 0.45].map((delay) => (
        <span key={delay} className="kini-ping" aria-hidden style={{
          position: 'absolute', zIndex: 0, left: '50%', top: '14%', width: '20%', height: '20%', margin: '-10% 0 0 -10%',
          borderRadius: '50%', border: '2px solid var(--red)', opacity: 0, animation: `kiniPing 1.3s ease-out ${delay}s infinite`,
        }} />
      ))}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/email/kini.png" alt="KINI, the Kinematic robot" width={size} height={size}
        style={{ width: '100%', height: '100%', display: 'block', position: 'relative', zIndex: 1 }} />
      <span className="kini-lid" aria-hidden style={{ ...lid, left: '35.7%' }} />
      <span className="kini-lid" aria-hidden style={{ ...lid, left: '51.7%' }} />
      <span aria-hidden style={{
        position: 'absolute', left: '22%', right: '22%', bottom: '-7%', height: '9%', background: 'rgba(10,14,26,.16)',
        borderRadius: '50%', filter: 'blur(5px)', animation: mood === 'idle' ? 'kiniShadow 3.6s ease-in-out infinite' : undefined,
      }} />
    </div>
  );
}

/** KINI's speech bubble, typed out. `text` may carry <b> for emphasis; nothing else is rendered as markup. */
export function KiniBubble({ text }: { text: string }) {
  const [shown, setShown] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  // Type by visible characters, never splitting a tag in half.
  const plain = text.replace(/<\/?b>/g, '');
  useEffect(() => {
    setShown(0);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setShown((n) => {
        if (n >= plain.length) { if (timer.current) clearInterval(timer.current); return n; }
        return n + 2;
      });
    }, 16);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [text, plain.length]);

  // Rebuild the visible slice with its <b> runs intact.
  const parts: Array<{ bold: boolean; text: string }> = [];
  let remaining = shown;
  for (const chunk of text.split(/(<b>.*?<\/b>)/g)) {
    if (!chunk || remaining <= 0) continue;
    const bold = chunk.startsWith('<b>');
    const body = bold ? chunk.slice(3, -4) : chunk;
    parts.push({ bold, text: body.slice(0, remaining) });
    remaining -= body.length;
  }
  return (
    <div aria-live="polite" style={{
      position: 'relative', background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: '14px 14px 14px 4px',
      padding: '11px 13px', fontSize: 13.5, lineHeight: 1.5, color: 'var(--text)', minHeight: 62, width: '100%', minWidth: 0,
    }}>
      {parts.map((p, i) => (p.bold ? <strong key={i} style={{ fontWeight: 650 }}>{p.text}</strong> : <span key={i}>{p.text}</span>))}
      {shown < plain.length && <span aria-hidden style={{ display: 'inline-block', width: 6, height: '1em', marginLeft: 1, verticalAlign: -2, background: 'var(--red)', animation: 'kiniCaret .8s steps(1) infinite' }} />}
    </div>
  );
}

/** The loader KINI shows while it is working something out: a rotating line, hopping dots, a shimmer. */
export function KiniWorking({ lines, minHeight = 260 }: { lines: string[]; minHeight?: number }) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    const t = setInterval(() => setIndex((n) => Math.min(lines.length - 1, n + 1)), 900);
    return () => clearInterval(t);
  }, [lines]);
  return (
    <div role="status" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '26px 10px', minHeight }}>
      <div style={{ fontFamily: 'var(--font-manrope)', fontWeight: 700, fontSize: 16, minHeight: '1.5em' }}>{lines[index]}</div>
      <div aria-hidden style={{ marginTop: 8 }}>
        {[0, 0.14, 0.28].map((d, i) => (
          <i key={d} className="kini-dot" style={{
            display: 'inline-block', width: 7, height: 7, margin: '0 3px', borderRadius: '50%',
            background: i === 0 ? 'var(--red)' : 'var(--text)', animation: `kiniHop 1s ${d}s infinite`,
          }} />
        ))}
      </div>
      {[72, 54, 64].map((w) => (
        <div key={w} className="kini-shimmer" aria-hidden style={{
          height: 11, width: `${w}%`, borderRadius: 6, marginTop: 9,
          background: 'linear-gradient(90deg, var(--border) 25%, var(--panel) 45%, var(--border) 65%)',
          backgroundSize: '300% 100%', animation: 'kiniShimmer 1.3s linear infinite',
        }} />
      ))}
    </div>
  );
}

/** A short burst for the moment the workspace is ready. Removes itself. */
export function KiniConfetti() {
  const [on, setOn] = useState(true);
  useEffect(() => { const t = setTimeout(() => setOn(false), 3600); return () => clearTimeout(t); }, []);
  if (!on) return null;
  const colours = ['#D01E2C', '#0A0E1A', '#F5F0EA', '#0A8A4E', '#C97A00'];
  return (
    <div className="kini-confetti" aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 5 }}>
      {Array.from({ length: 46 }, (_, k) => (
        <i key={k} style={{
          position: 'absolute', top: -12, left: `${(k * 37) % 100}%`, width: 8, height: 13, borderRadius: 2,
          background: colours[k % colours.length], animation: `kiniFall ${1.3 + ((k * 7) % 16) / 10}s linear ${((k * 3) % 5) / 10}s forwards`,
        }} />
      ))}
    </div>
  );
}
