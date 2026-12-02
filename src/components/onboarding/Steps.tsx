'use client';
import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { T } from '../ui';
import { KiniWorking, type KiniMood } from './Kini';
import {
  MANUAL_ROLES, canPinFieldTiles, credentialsCsv, crmTiles, ffmTiles, fieldKey, importUsers, manualUsers, needsOptions, onboardingApi, onboardingError, readTable, rowsToUsers,
  type Answers, type DraftField, type DraftForm, type DraftMode, type DraftQuestion, type DraftStage, type ImportResult, type ImportedUser, type ManualRow, type OnboardingState, type StepId,
} from '../../lib/onboarding';

/**
 * The questions KINI asks, one component per step.
 *
 * Which of these a client ever sees is decided by the server from the modules the operator activated —
 * the wizard only renders the steps it is handed. Each step writes into `answers[step]`, and where a
 * question is here it is because the answer configures something real (see `planJobs`); a question whose
 * answer would go nowhere has no business being asked.
 */
export interface StepProps {
  state: OnboardingState;
  answers: Answers;
  patch: <K extends keyof Answers>(step: K, value: Partial<NonNullable<Answers[K]>>) => void;
  say: (text: string) => void;
  setMood: (mood: KiniMood, forMs?: number) => void;
  /** Lets a step hold the Continue button while it is busy (drafting, importing). */
  setBusy: (busy: boolean) => void;
}

// ── Atoms ────────────────────────────────────────────────────────────────────

const h2: CSSProperties = { fontFamily: T.heading, fontSize: 21, fontWeight: 800, letterSpacing: '-0.4px', margin: '0 0 4px', color: T.text };
const sub: CSSProperties = { margin: '0 0 16px', color: T.dim, fontSize: 14, maxWidth: '62ch', lineHeight: 1.5 };

export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (<><h2 style={h2}>{title}</h2>{children ? <p style={sub}>{children}</p> : null}</>);
}

export function Q({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div style={{ margin: '18px 0 8px' }}>
      <div style={{ fontFamily: T.heading, fontWeight: 700, fontSize: 14.5, color: T.text }}>{children}</div>
      {hint ? <div style={{ fontSize: 12.5, color: T.dim, marginTop: 2 }}>{hint}</div> : null}
    </div>
  );
}

export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} style={{
      border: `1.5px solid ${on ? T.text : T.border}`, background: on ? T.text : T.card, color: on ? 'var(--bg)' : T.text, fontWeight: on ? 600 : 400,
      fontFamily: 'inherit', fontSize: 13, padding: '6px 12px', borderRadius: T.radius.pill, cursor: 'pointer',
      transition: 'all .16s cubic-bezier(.3,1.5,.5,1)', transform: on ? 'scale(1.04)' : 'none',
    }}>{children}</button>
  );
}

export function Chips({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>{children}</div>;
}

export function OptionCard({ on, onClick, title, hint, icon }: { on: boolean; onClick: () => void; title: string; hint?: string; icon?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} style={{
      textAlign: 'left', background: on ? T.redWash : T.card, border: `1.5px solid ${on ? T.red : T.border}`, borderRadius: T.radius.lg,
      padding: '11px 12px', cursor: 'pointer', fontFamily: 'inherit', color: T.text, minWidth: 0,
      transition: 'transform .16s cubic-bezier(.3,1.5,.5,1), border-color .16s, background .16s', transform: on ? 'scale(1.02)' : 'none',
    }}>
      <b style={{ display: 'block', fontFamily: T.heading, fontSize: 13.8, fontWeight: 700 }}>{icon ? `${icon}  ` : ''}{title}</b>
      {hint ? <span style={{ display: 'block', fontSize: 12, color: T.dim, marginTop: 2 }}>{hint}</span> : null}
    </button>
  );
}

export function Grid({ children, min = 170 }: { children: ReactNode; min?: number }) {
  return <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 9 }}>{children}</div>;
}

const inputStyle: CSSProperties = {
  font: 'inherit', fontSize: 14, color: T.text, background: T.field, border: `1.5px solid ${T.border}`, borderRadius: T.radius.md, padding: '8px 11px', minWidth: 0,
};

function Num({ id, value, onChange, prefix, suffix, min = 0 }: { id: string; value: number | undefined; onChange: (n: number) => void; prefix?: string; suffix?: string; min?: number }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13.5, color: T.dim }}>
      {prefix}
      <input id={id} type="number" min={min} value={value ?? ''} onChange={(e) => onChange(Math.max(min, Number(e.target.value) || 0))}
        style={{ ...inputStyle, width: 104, fontVariantNumeric: 'tabular-nums' }} />
      {suffix}
    </span>
  );
}

/** A plain-language explanation of a concept the client may not have met — what it is, and what it is for. */
export function Explain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ border: `1px solid ${T.border}`, borderLeft: `3px solid ${T.red}`, background: T.panel, borderRadius: T.radius.lg, padding: '12px 14px', marginBottom: 14 }}>
      <div style={{ fontFamily: T.mono, fontSize: 10.5, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: T.red, marginBottom: 5 }}>{title}</div>
      <div style={{ fontSize: 13.5, lineHeight: 1.55, color: T.text }}>{children}</div>
    </div>
  );
}

// ── Editing a draft ──────────────────────────────────────────────────────────

/**
 * The choice on every step KINI drafts for the client: go with it, or open it up.
 * It is a view, not a fork — switching back to "as it is" keeps whatever was edited.
 */
function DraftChoice({ mode, onChange, noun }: { mode: DraftMode; onChange: (m: DraftMode) => void; noun: string }) {
  return (
    <div role="group" aria-label={`How to use the drafted ${noun}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 9, marginBottom: 14 }}>
      <OptionCard on={mode === 'as_is'} onClick={() => onChange('as_is')} title="Use it as it is" hint={`Go with the ${noun} shown below. You can change it later.`} />
      <OptionCard on={mode === 'edit'} onClick={() => onChange('edit')} title="Let me edit it" hint="Rename, change the type, add your own or remove." />
    </div>
  );
}

/** A comma-separated list of options. Keeps the text as typed, so a trailing comma or space is not eaten mid-word. */
function OptionsInput({ value, onChange, label }: { value: string[] | undefined; onChange: (o: string[]) => void; label: string }) {
  const [text, setText] = useState(() => (value ?? []).join(', '));
  return (
    <input aria-label={label} value={text} placeholder="Options, separated by commas — e.g. Hot, Warm, Cold"
      onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(',').map((x) => x.trim()).filter(Boolean)); }}
      style={{ ...inputStyle, flex: '1 1 100%', fontSize: 13, padding: '7px 9px' }} />
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} style={{
      width: 30, height: 30, flexShrink: 0, borderRadius: T.radius.md, border: `1.5px solid ${T.border}`, background: T.card, color: T.dim,
      cursor: 'pointer', fontSize: 16, lineHeight: 1, display: 'inline-grid', placeItems: 'center', fontFamily: 'inherit',
    }}>×</button>
  );
}

const editRow: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: `1px solid ${T.border}` };
const tick: CSSProperties = { accentColor: 'var(--red)', width: 16, height: 16, flexShrink: 0 };
const hintLine: CSSProperties = { flex: '1 1 100%', fontSize: 12, color: T.warn };

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', padding: '7px 0' }}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: 'var(--red)', width: 16, height: 16, marginTop: 2 }} />
      <span><span style={{ fontSize: 14, color: T.text, fontWeight: 550 }}>{label}</span>{hint ? <span style={{ display: 'block', fontSize: 12.5, color: T.dim }}>{hint}</span> : null}</span>
    </label>
  );
}

const toggleIn = <V,>(list: V[] | undefined, value: V): V[] => {
  const cur = list ?? [];
  return cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
};

// ── Welcome ──────────────────────────────────────────────────────────────────

const STEP_BLURB: Partial<Record<StepId, [string, string]>> = {
  team: ['Your team', 'Drop in a list and everyone is added'],
  business: ['Your business', 'So I speak your language'],
  leads: ['Lead management', 'A lead form and pipeline built for you'],
  activities: ['Field activities', 'What your team does in a day'],
  forms: ['Custom forms', 'What they fill in on the phone'],
  field: ['Attendance', 'Shifts, weekly off, check-in rules'],
  supply: ['Supply chain', 'How your goods reach customers'],
  expenses: ['Expenses', 'What you reimburse, and the limits'],
  insights: ['Your dashboard', 'Only the numbers you care about'],
};

export function Welcome({ state, say }: StepProps) {
  const first = (state.user.name || '').trim().split(/\s+/)[0];
  useEffect(() => { say(`Hi${first ? ` ${first}` : ''} — I'm <b>KINI</b>. I'll ask only about what your plan includes, and you can change any of it later.`); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Heading title={`Welcome to Kinematic${first ? `, ${first}` : ''}.`}>
        A few questions and your workspace arranges itself around how {state.client?.name ?? 'your company'} actually works. About ten minutes, and you can stop and pick up again any time.
      </Heading>
      <Q>Here is what we will set up</Q>
      <Grid>
        {state.steps.filter((s) => STEP_BLURB[s]).map((s) => (
          <div key={s} className="kini-pop" style={{ border: `1.5px solid ${T.border}`, borderRadius: T.radius.lg, padding: '11px 12px', background: T.card }}>
            <b style={{ display: 'block', fontFamily: T.heading, fontSize: 13.8 }}>{STEP_BLURB[s]![0]}</b>
            <span style={{ display: 'block', fontSize: 12, color: T.dim, marginTop: 2 }}>{STEP_BLURB[s]![1]}</span>
          </div>
        ))}
      </Grid>
    </>
  );
}

// ── Team ─────────────────────────────────────────────────────────────────────

export function Team({ answers, patch, say, setMood, setBusy }: StepProps) {
  const [how, setHow] = useState<'upload' | 'type'>('upload');
  const [users, setUsers] = useState<ImportedUser[]>([]);
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<ImportResult[]>([]);
  // The "type them in" table. Three empty rows to start, so it reads as a table and not a single field.
  const blank = (): ManualRow => ({ name: '', login: '', role: MANUAL_ROLES[0] });
  const [rows, setRows] = useState<ManualRow[]>(() => [blank(), blank(), blank()]);
  const [typedResults, setTypedResults] = useState<ImportResult[]>([]);
  const [tried, setTried] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const already = answers.team?.imported ?? 0;

  useEffect(() => {
    say(already ? `You already added <b>${already} people</b>. Add more, or carry on.` : "Drag the list you already have into the box, or type people in. No template needed — I'll match your column names myself.");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const take = async (file: File | undefined | null) => {
    if (!file) return;
    setError(''); setResults([]); setReading(true); setMood('think');
    say('Reading it now — matching your columns to mine.');
    try {
      const parsed = rowsToUsers(await readTable(file));
      if (!parsed.length) {
        setError('I could not find a column of names in that file. Check the first row has headings like Name, Mobile, Role.');
        say("I couldn't find the names in that one. Does the first row have column headings?");
        setUsers([]);
      } else {
        setUsers(parsed);
        const bad = parsed.filter((u) => u.problem).length;
        const cities = new Set(parsed.map((u) => u.city).filter(Boolean)).size;
        say(`Found <b>${parsed.length} people</b>${cities ? ` across ${cities} ${cities === 1 ? 'city' : 'cities'}` : ''}.${bad ? ` ${bad} need a fix before I can add them.` : ' Every row looks good.'}`);
        setMood('cheer', 1400);
      }
    } catch {
      setError('That file could not be read. Try saving it as CSV or .xlsx.');
      say("I couldn't open that file. A CSV or an Excel .xlsx works best.");
    } finally { setReading(false); setMood('idle'); }
  };

  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); void take(e.dataTransfer?.files?.[0]); };
  const ready = users.filter((u) => !u.problem);

  // One path for both ways in: a typed row and a row from a file are created by the same call.
  const create = async (list: ImportedUser[], keep: (out: ImportResult[]) => void) => {
    const good = list.filter((u) => !u.problem);
    if (!good.length || progress) return;
    setBusy(true); setMood('think'); say(`Adding ${good.length} ${good.length === 1 ? 'person' : 'people'}. Each one goes through the same checks as adding them by hand.`);
    const out = await importUsers(list, (done, total) => setProgress({ done, total }));
    const ok = out.filter((r) => r.ok).length;
    const failed = out.length - ok;
    keep(out); setProgress(null); setBusy(false);
    patch('team', { imported: already + ok, failed, skipped: list.length - good.length });
    await onboardingApi.applied('users.import', failed === 0, { detail: `${ok} added, ${failed} failed` }).catch(() => undefined);
    setMood(ok ? 'cheer' : 'idle', 1600);
    say(ok ? `<b>${ok} ${ok === 1 ? 'login' : 'logins'} created.</b>${failed ? ` ${failed} could not be added — the reason is beside each name.` : ''} Download their sign-in details before you move on.` : 'None of them could be added. The reason is beside each name.');
  };

  const download = (list: ImportResult[]) => {
    const blob = new Blob([credentialsCsv(list)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'kinematic-sign-in-details.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Typed rows -> the same checked shape a file gives. `at[i]` is where row i landed in that list (or -1 if empty).
  const typed = manualUsers(rows);
  const at: number[] = []; { let k = 0; rows.forEach((r) => { at.push(r.name.trim() || r.login.trim() ? k++ : -1); }); }
  const typedReady = typed.filter((u) => !u.problem);
  const typedDone = typedResults.length > 0;
  const setRow = (i: number, next: Partial<ManualRow>) => setRows((all) => all.map((r, k) => (k === i ? { ...r, ...next } : r)));
  const switchTo = (next: 'upload' | 'type') => {
    setHow(next);
    say(next === 'type' ? 'Type a name and an email or mobile for each person. I will create their logins and give you a first password for each.' : "Drag the list you already have into the box. I'll match your column names myself.");
  };
  const submitTyped = () => { setTried(true); if (typedReady.length) void create(typed, setTypedResults); else say('Each person needs a name and an email or a 10-digit mobile before I can create their login.'); };
  const cell: CSSProperties = { padding: '6px 8px', borderTop: `1px solid ${T.border}`, verticalAlign: 'top' };

  return (
    <>
      <Heading title="Who is on your team?">Drag in the list you already have, or type people in. Either way I create their logins.</Heading>
      <div role="group" aria-label="How to add your team" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 9, marginBottom: 12 }}>
        <OptionCard on={how === 'upload'} onClick={() => switchTo('upload')} title="Upload a list" hint="An Excel sheet or a CSV, columns in any order." />
        <OptionCard on={how === 'type'} onClick={() => switchTo('type')} title="Type them in" hint="A name and an email or mobile for each person." />
      </div>

      {how === 'type' && (
        <div className="kini-enter">
          <div style={{ overflowX: 'auto', border: `1px solid ${T.border}`, borderRadius: T.radius.lg }}>
            <table data-testid="team-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr>{['Name', 'Email or mobile', 'Role', ''].map((h, k) => (
                <th key={k} style={{ textAlign: 'left', fontFamily: T.mono, fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: T.mute, padding: '7px 10px', background: T.panel, whiteSpace: 'nowrap' }}>{h}</th>
              ))}</tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const u = at[i] >= 0 ? typed[at[i]] : undefined;
                  // A result belongs to the k-th row that was good enough to send.
                  const sent = u && !u.problem ? typedReady.indexOf(u) : -1;
                  const res = typedDone && sent >= 0 ? typedResults[sent] : undefined;
                  const showProblem = !typedDone && u?.problem && (tried || r.login.trim().length > 0);
                  return (
                    <tr key={i}>
                      <td style={{ ...cell, minWidth: 170 }}>
                        <input aria-label={`Person ${i + 1} name`} value={r.name} disabled={typedDone} onChange={(e) => setRow(i, { name: e.target.value })} placeholder="Full name" style={{ ...inputStyle, width: '100%', fontSize: 13.5, padding: '7px 9px' }} />
                        {showProblem && <div role="alert" style={{ fontSize: 11.5, marginTop: 3, color: T.red }}>{u!.problem}</div>}
                        {res && <div style={{ fontSize: 11.5, marginTop: 3, color: res.ok ? T.ok : T.red }}>{res.ok ? 'Login created' : res.error}</div>}
                      </td>
                      <td style={{ ...cell, minWidth: 190 }}>
                        <input aria-label={`Person ${i + 1} email or mobile`} value={r.login} disabled={typedDone} onChange={(e) => setRow(i, { login: e.target.value })} placeholder="name@company.com or 98XXXXXXXX" inputMode="email" autoCapitalize="none" style={{ ...inputStyle, width: '100%', fontSize: 13.5, padding: '7px 9px' }} />
                      </td>
                      <td style={{ ...cell, minWidth: 150 }}>
                        <select aria-label={`Person ${i + 1} role`} value={r.role} disabled={typedDone} onChange={(e) => setRow(i, { role: e.target.value })} style={{ ...inputStyle, width: '100%', fontSize: 13.5, padding: '7px 9px' }}>
                          {MANUAL_ROLES.map((x) => <option key={x} value={x}>{x}</option>)}
                        </select>
                      </td>
                      <td style={{ ...cell, width: 40 }}>
                        {!typedDone && rows.length > 1 && <RemoveButton label={`Remove person ${i + 1}`} onClick={() => setRows((all) => all.filter((_, k) => k !== i))} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {progress && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 13, color: T.dim }}>Adding {progress.done} of {progress.total}…</div>
              <div style={{ height: 6, borderRadius: 4, background: T.border, overflow: 'hidden', marginTop: 5 }}>
                <i style={{ display: 'block', height: '100%', width: `${(progress.done / progress.total) * 100}%`, background: T.red, borderRadius: 4, transition: 'width .3s ease' }} />
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
            {!typedDone && <button type="button" onClick={() => setRows((all) => [...all, blank()])} style={btnGhost}>Add another person</button>}
            {!typedDone && <button type="button" onClick={submitTyped} disabled={!typed.length || !!progress} style={{ ...btnPrimary, opacity: !typed.length || progress ? 0.5 : 1 }}>Create {typedReady.length || ''} {typedReady.length === 1 ? 'login' : 'logins'}</button>}
            {typedResults.some((x) => x.ok) && <button type="button" onClick={() => download(typedResults)} style={btnPrimary}>Download sign-in details</button>}
            {typedDone && <button type="button" onClick={() => { setRows([blank(), blank(), blank()]); setTypedResults([]); setTried(false); }} style={btnGhost}>Add more people</button>}
          </div>
          {typedResults.some((x) => x.ok) ? (
            <p style={{ fontSize: 12.5, color: T.dim, marginTop: 8, maxWidth: '62ch' }}>
              Each person has a first password in that file. It is shown once and not kept anywhere — download it now and share each line privately.
            </p>
          ) : (
            <p style={{ fontSize: 12.5, color: T.mute, marginTop: 8, maxWidth: '62ch' }}>I make a first password for each person and hand you the list. They sign in with the email or mobile you typed.</p>
          )}
        </div>
      )}

      {how === 'upload' && (
      <>
      <div onDragEnter={(e) => { e.preventDefault(); setOver(true); }} onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)} onDrop={onDrop} data-testid="team-drop" style={{
          border: `2px dashed ${over ? T.red : T.border}`, borderRadius: 16, padding: '24px 16px', textAlign: 'center',
          background: over ? T.redWash : T.panel, transition: 'all .2s', transform: over ? 'scale(1.01)' : 'none',
        }}>
        <b style={{ fontFamily: T.heading, display: 'block', fontSize: 16 }}>Drop your user list here</b>
        <small style={{ color: T.dim, display: 'block', margin: '3px 0 10px' }}>Name, mobile or email, role, city, who they report to — in any order, under any heading</small>
        <input ref={fileRef} type="file" accept=".csv,.xlsx,text/csv" hidden aria-label="User list file" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
        <button type="button" onClick={() => fileRef.current?.click()} style={{ ...btnGhost }}>Choose a file</button>
      </div>
      {reading && <KiniWorking lines={['Reading your list', 'Matching the columns']} minHeight={110} />}
      {error && <p role="alert" style={{ color: T.red, fontSize: 13.5, marginTop: 10 }}>{error}</p>}

      {users.length > 0 && !reading && (
        <div className="kini-enter">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', marginTop: 12 }}>
            <Stat n={users.length} label="people" />
            <Stat n={new Set(users.map((u) => u.role_label)).size} label="roles" />
            <Stat n={new Set(users.map((u) => u.city).filter(Boolean)).size} label="cities" />
          </div>
          {users.length - ready.length > 0 && (
            <div style={{ marginTop: 9, fontSize: 13, color: T.warn, background: T.warnWash, borderRadius: 9, padding: '7px 10px' }}>
              <b>{users.length - ready.length}</b> {users.length - ready.length === 1 ? 'row needs' : 'rows need'} a fix and will be left out. Correct the file and drop it again to include them.
            </div>
          )}
          <div style={{ overflowX: 'auto', border: `1px solid ${T.border}`, borderRadius: T.radius.lg, marginTop: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
              <thead><tr>{['Name', 'Sign in with', 'Role', 'City'].map((h) => (
                <th key={h} style={{ textAlign: 'left', fontFamily: T.mono, fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: T.mute, padding: '7px 10px', background: T.panel, whiteSpace: 'nowrap' }}>{h}</th>
              ))}</tr></thead>
              <tbody>
                {users.slice(0, 8).map((u, i) => {
                  const r = results.find((x) => x.name === u.name && x.login === (u.email || u.mobile));
                  return (
                    <tr key={`${u.name}-${i}`}>
                      {/* The outcome sits under the name, not in a column of its own: on a phone a fifth column
                          scrolls out of sight, and the reason a row was left out is the one thing that must be read. */}
                      <td style={{ ...td, whiteSpace: 'normal', minWidth: 150 }}>
                        {u.name}
                        {(u.problem || r) && (
                          <div style={{ fontSize: 11.5, marginTop: 2, color: u.problem || (r && !r.ok) ? T.red : T.ok }}>{u.problem || (r!.ok ? 'Added' : r!.error)}</div>
                        )}
                      </td>
                      <td style={td}>{u.email || u.mobile || '—'}</td><td style={td}>{u.role_label}</td><td style={td}>{u.city || '—'}</td>
                    </tr>
                  );
                })}
                {users.length > 8 && <tr><td colSpan={4} style={{ ...td, color: T.mute }}>+ {users.length - 8} more</td></tr>}
              </tbody>
            </table>
          </div>
          {progress && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 13, color: T.dim }}>Adding {progress.done} of {progress.total}…</div>
              <div style={{ height: 6, borderRadius: 4, background: T.border, overflow: 'hidden', marginTop: 5 }}>
                <i style={{ display: 'block', height: '100%', width: `${(progress.done / progress.total) * 100}%`, background: T.red, borderRadius: 4, transition: 'width .3s ease' }} />
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
            {!results.length && <button type="button" onClick={() => void create(users, setResults)} disabled={!ready.length || !!progress} style={{ ...btnPrimary, opacity: !ready.length || progress ? 0.5 : 1 }}>Add {ready.length} {ready.length === 1 ? 'person' : 'people'}</button>}
            {results.some((r) => r.ok) && <button type="button" onClick={() => download(results)} style={btnPrimary}>Download sign-in details</button>}
          </div>
          {results.some((r) => r.ok) && (
            <p style={{ fontSize: 12.5, color: T.dim, marginTop: 8, maxWidth: '62ch' }}>
              Each person has a first password in that file. It is shown once and not kept anywhere — download it now and share each line privately.
            </p>
          )}
        </div>
      )}
      </>
      )}
      {!users.length && !typed.length && already === 0 && <p style={{ fontSize: 12.5, color: T.mute, marginTop: 12 }}>No one to add right now? Carry on — you can add people from Manpower any time.</p>}
    </>
  );
}

const td: CSSProperties = { padding: '7px 10px', borderTop: `1px solid ${T.border}`, whiteSpace: 'nowrap' };
const btnPrimary: CSSProperties = { fontFamily: T.heading, fontWeight: 700, fontSize: 14, borderRadius: T.radius.md, padding: '9px 18px', cursor: 'pointer', background: T.red, color: '#fff', border: `1.5px solid ${T.red}` };
const btnGhost: CSSProperties = { fontFamily: T.heading, fontWeight: 700, fontSize: 13.5, borderRadius: T.radius.md, padding: '8px 16px', cursor: 'pointer', background: T.card, color: T.text, border: `1.5px solid ${T.border}` };

function Stat({ n, label }: { n: number; label: string }) {
  return (<span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6 }}><b style={{ fontFamily: T.heading, fontSize: 24, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{n}</b><span style={{ fontSize: 12.5, color: T.dim }}>{label}</span></span>);
}

// ── Business ─────────────────────────────────────────────────────────────────

export function Business({ state, answers, patch, say, setMood }: StepProps) {
  const b = answers.business ?? {};
  useEffect(() => { say('What do you sell, and to whom? Type it the way you would explain it to a new hire.'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Heading title="Tell me about the business.">One or two sentences is plenty. It is what I use to talk about your work in your words{state.steps.includes('leads') ? ', and to draft your lead form' : ''}.</Heading>
      <textarea id="ob-biz" aria-label="About the business" value={b.description ?? ''} onChange={(e) => patch('business', { description: e.target.value })}
        placeholder="e.g. We sell TMT bars and cement to contractors and builders across Maharashtra, through a network of dealers."
        style={{ ...inputStyle, width: '100%', minHeight: 78, resize: 'vertical' }} />
      <Q>Closest to what you do</Q>
      <Chips>{state.catalogue.industries.map((i) => (
        <Chip key={i.id} on={b.industry === i.id} onClick={() => { patch('business', { industry: i.id }); setMood('nod', 500); say(`Got it — <b>${i.label}</b>. I know what the work looks like there.`); }}>{i.label}</Chip>
      ))}</Chips>
      <Q>You sell to</Q>
      <Chips>
        {([['b2b', 'Businesses'], ['b2c', 'Consumers'], ['both', 'Both']] as const).map(([k, label]) => (
          <Chip key={k} on={b.sell_to === k} onClick={() => patch('business', { sell_to: k })}>{label}</Chip>
        ))}
      </Chips>
      <Q hint="States or cities — however you would say it.">Where do you operate?</Q>
      <input id="ob-regions" aria-label="Where you operate" value={b.regions ?? ''} onChange={(e) => patch('business', { regions: e.target.value })} placeholder="e.g. Maharashtra and Gujarat" style={{ ...inputStyle, width: '100%' }} />
      <Q>From first contact to a sale usually takes</Q>
      <Chips>{['the same day', 'a few days', 'a few weeks', 'a few months'].map((c) => (
        <Chip key={c} on={b.sales_cycle === c} onClick={() => patch('business', { sales_cycle: c })}>{c.replace(/^./, (x) => x.toUpperCase())}</Chip>
      ))}</Chips>
      <Q hint="I will use your word for them everywhere I can.">What do you call your people in the field?</Q>
      <input id="ob-title" aria-label="What you call field staff" value={b.field_title ?? ''} onChange={(e) => patch('business', { field_title: e.target.value })} placeholder="e.g. Sales officers" style={{ ...inputStyle, width: '100%', maxWidth: 320 }} />
    </>
  );
}

// ── Lead management ──────────────────────────────────────────────────────────

const STANDARD_FIELDS = ['Name', 'Mobile', 'Company', 'City', 'Lead source', 'Owner'];
const FIELD_TYPE_LABEL: Record<string, string> = { text: 'Text', longtext: 'Long text', number: 'Number', currency: 'Amount', date: 'Date', select: 'Pick one', multiselect: 'Pick several', boolean: 'Yes / no', phone: 'Phone', email: 'Email' };

export function Leads({ answers, patch, say, setMood, setBusy }: StepProps) {
  const L = answers.leads ?? {};
  const [drafting, setDrafting] = useState(false);
  const [newField, setNewField] = useState('');

  useEffect(() => {
    if (L.fields?.length) { say(`Here is your lead form — ${L.fields.length} fields specific to your business, on top of the standard ones.`); return; }
    let alive = true;
    setDrafting(true); setBusy(true); setMood('think'); say('Give me a moment — drafting a lead form for your business.');
    onboardingApi.draftLeadForm()
      .then((d) => {
        if (!alive) return;
        patch('leads', {
          fields: d.fields.map((f) => ({ ...f, enabled: true })), stages: d.stages, draft_source: d.source,
          sources: L.sources ?? ['Field visits', 'Referrals'], stagnant_days: L.stagnant_days ?? 7,
        });
        setMood('cheer', 1800);
        say(`Here is my draft: <b>${d.fields.length} fields</b> specific to your business, and a ${d.stages.length}-stage pipeline. Use it as it is, or edit it.`);
      })
      .catch((e) => { if (alive) say(onboardingError(e, 'I could not draft the form just now. You can carry on and build it in Settings later.')); })
      .finally(() => { if (alive) { setDrafting(false); setBusy(false); } });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (drafting) return <KiniWorking lines={['Reading about your business', 'Working out what your team needs to capture', 'Drafting the fields', 'Laying out your pipeline']} />;

  const mode: DraftMode = L.mode ?? 'as_is';
  const fields = L.fields ?? [];
  const stages = L.stages ?? [];
  const setField = (i: number, next: Partial<DraftField>) => patch('leads', { fields: fields.map((f, k) => (k === i ? { ...f, ...next } : f)) });
  // Renaming a field renames its key too, unless that would be empty or collide — then the old key stays.
  const rename = (i: number, label: string) => {
    const key = fieldKey(label);
    const free = key && !fields.some((f, k) => k !== i && f.field_key === key);
    setField(i, { label, field_key: free ? key : fields[i].field_key });
  };
  const addField = () => {
    const label = newField.trim();
    const key = fieldKey(label);
    if (!label || !key || fields.some((f) => f.field_key === key)) return;
    patch('leads', { fields: [...fields, { label, field_key: key, field_type: 'text', enabled: true }] });
    setNewField('');
  };
  const setStages = (next: DraftStage[]) => patch('leads', { stages: next });
  const addStage = () => {
    // A new step goes in before the closing ones (Won / Lost), where an open stage belongs.
    const at = stages.findIndex((s) => s.stage_type !== 'open');
    const stage: DraftStage = { name: 'New stage', stage_type: 'open', probability: 50 };
    setStages(at < 0 ? [...stages, stage] : [...stages.slice(0, at), stage, ...stages.slice(at)]);
  };
  const choose = (m: DraftMode) => {
    patch('leads', { mode: m });
    say(m === 'edit' ? 'Go ahead. Rename a field, change what kind of answer it takes, add your own or remove one. Nothing is built until the end.' : 'Good. I will build it exactly as shown. You can still change any of it later in Settings.');
  };
  const shown = fields.filter((f) => f.enabled !== false && f.label.trim());

  return (
    <>
      <Heading title="Your lead form, drafted.">This is what your team fills in when they find a new customer. Fewer fields means more leads actually get logged.</Heading>
      <DraftChoice mode={mode} onChange={choose} noun="lead form" />

      {mode === 'as_is' ? (
        <div data-testid="lead-form-preview" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 7 }}>
          {STANDARD_FIELDS.map((f) => (<div key={f} style={{ ...rowBox, color: T.dim }}>{f}<span style={tag}>Standard</span></div>))}
          {shown.map((f, i) => (
            <div key={f.field_key} className="kini-enter" style={{ ...rowBox, animationDelay: `${i * 50}ms` }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.label}</span>
              <span style={{ ...tag, background: T.redWash, color: T.red }}>{FIELD_TYPE_LABEL[needsOptions(f.field_type, f.options) ? 'text' : f.field_type] ?? f.field_type}</span>
            </div>
          ))}
        </div>
      ) : (
        <div data-testid="lead-form-editor" className="kini-enter">
          <p style={{ fontSize: 12.5, color: T.dim, margin: '0 0 8px' }}>
            {STANDARD_FIELDS.join(', ')} are always on the form. These are the fields I added for your business:
          </p>
          {fields.map((f, i) => {
            const choice = f.field_type === 'select' || f.field_type === 'multiselect';
            return (
              <div key={i} data-testid="lead-field-row" style={{ ...editRow, opacity: f.enabled !== false ? 1 : 0.55 }}>
                <input type="checkbox" aria-label={`Include ${f.label || `field ${i + 1}`}`} checked={f.enabled !== false} onChange={(e) => setField(i, { enabled: e.target.checked })} style={tick} />
                <input aria-label={`Field ${i + 1} name`} value={f.label} onChange={(e) => rename(i, e.target.value)} placeholder="Field name" style={{ ...inputStyle, flex: '2 1 130px', fontSize: 13.5, padding: '7px 9px' }} />
                <select aria-label={`Field ${i + 1} type`} value={f.field_type} onChange={(e) => setField(i, { field_type: e.target.value })} style={{ ...inputStyle, flex: '1 1 104px', fontSize: 13.5, padding: '7px 9px' }}>
                  {Object.entries(FIELD_TYPE_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
                <RemoveButton label={`Remove ${f.label || `field ${i + 1}`}`} onClick={() => patch('leads', { fields: fields.filter((_, k) => k !== i) })} />
                {choice && <OptionsInput label={`Field ${i + 1} options`} value={f.options} onChange={(o) => setField(i, { options: o })} />}
                {choice && needsOptions(f.field_type, f.options) && <small style={hintLine}>Add at least two options, separated by commas. Until then this is built as a plain text field.</small>}
              </div>
            );
          })}
          {!fields.length && <p style={{ fontSize: 13, color: T.mute }}>No extra fields. Add one below, or carry on with the standard form.</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 9, flexWrap: 'wrap' }}>
            <input aria-label="Add a field" value={newField} onChange={(e) => setNewField(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addField(); } }}
              placeholder="Something missing? Type a field name" style={{ ...inputStyle, flex: 1, minWidth: 200 }} />
            <button type="button" onClick={addField} style={btnGhost}>Add field</button>
          </div>
        </div>
      )}

      <Q hint={mode === 'edit' ? 'The steps a lead moves through. Rename them in your own words; the last ones close the lead.' : 'The steps a lead moves through. You can rename and reorder these any time in Settings.'}>Your pipeline</Q>
      {mode === 'as_is' ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {stages.map((s, k) => (
            <span key={`${s.name}-${k}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {k > 0 && <span aria-hidden style={{ color: T.mute }}>→</span>}
              <span className="kini-enter" style={{ background: s.stage_type === 'won' ? T.ok : T.text, color: s.stage_type === 'won' ? '#04180B' : 'var(--bg)', fontSize: 12.5, fontWeight: 600, padding: '5px 11px', borderRadius: 7, animationDelay: `${k * 80}ms` }}>{s.name}</span>
            </span>
          ))}
        </div>
      ) : (
        <div data-testid="pipeline-editor">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, alignItems: 'center' }}>
            {stages.map((s, k) => (
              <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <input aria-label={`Stage ${k + 1} name`} value={s.name} onChange={(e) => setStages(stages.map((x, n) => (n === k ? { ...x, name: e.target.value } : x)))}
                  style={{ ...inputStyle, width: 132, fontSize: 13, padding: '6px 9px', borderColor: s.stage_type === 'won' ? T.ok : T.border }} />
                {s.stage_type === 'open' && stages.filter((x) => x.stage_type === 'open').length > 1 && <RemoveButton label={`Remove stage ${s.name || k + 1}`} onClick={() => setStages(stages.filter((_, n) => n !== k))} />}
              </span>
            ))}
            {stages.length < 7 && <button type="button" onClick={addStage} style={{ ...btnGhost, fontSize: 12.5, padding: '6px 12px' }}>Add a stage</button>}
          </div>
        </div>
      )}

      <Q>Where do your leads come from?</Q>
      <Chips>{['Field visits', 'Referrals', 'WhatsApp', 'Website', 'Google Ads', 'Phone / IVR', 'Events'].map((s) => (
        <Chip key={s} on={(L.sources ?? []).includes(s)} onClick={() => patch('leads', { sources: toggleIn(L.sources, s) })}>{s}</Chip>
      ))}</Chips>

      <Q hint="I will nudge the owner, then their manager, when a lead sits untouched this long.">When has a lead gone cold?</Q>
      <Num id="ob-stagnant" value={L.stagnant_days} onChange={(n) => patch('leads', { stagnant_days: n })} prefix="After" suffix="days without contact" min={1} />

      <Q hint="In your words. I use this when I rank and summarise leads for you.">What makes a lead worth chasing?</Q>
      <textarea aria-label="What makes a lead worth chasing" value={L.qualified ?? ''} onChange={(e) => patch('leads', { qualified: e.target.value })}
        placeholder="e.g. A site that has reached the structure stage and needs more than 10 tonnes." style={{ ...inputStyle, width: '100%', minHeight: 58, resize: 'vertical' }} />
    </>
  );
}

const rowBox: CSSProperties = { display: 'flex', alignItems: 'center', gap: 9, padding: '8px 11px', border: `1px solid ${T.border}`, borderRadius: T.radius.md, background: T.card, fontSize: 13.5, minWidth: 0 };
const tag: CSSProperties = { fontFamily: T.mono, fontSize: 9.5, letterSpacing: '.07em', textTransform: 'uppercase', padding: '2px 6px', borderRadius: 5, background: T.panel, color: T.mute, marginLeft: 'auto', whiteSpace: 'nowrap' };

// ── Field activities ─────────────────────────────────────────────────────────

export function Activities({ state, answers, patch, say, setMood }: StepProps) {
  const A = answers.activities ?? {};
  const selected = A.selected ?? [];
  const who = answers.business?.field_title?.trim() || 'your field team';
  useEffect(() => { say(`Tap everything ${who} does. Each one becomes an activity they can log from the app.`); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Heading title={`What does ${who} actually do in a day?`}>Pick everything that applies. These are the tasks they will log on the phone, and what your reports will be built from.</Heading>
      <Explain title="What an activity is">
        An <b>activity</b> is one kind of task in the field — a visit, a stock check, a collection. Your team picks it on the app when they start,
        so every day adds up to a count of real work: how many visits, how many demos, by whom, and where.
      </Explain>
      <Grid min={210}>
        {state.catalogue.activities.map((a) => (
          <OptionCard key={a.id} on={selected.includes(a.id)} icon={a.icon} title={a.label} hint={a.hint}
            onClick={() => {
              const next = toggleIn(selected, a.id);
              patch('activities', { selected: next });
              // A form drafted for the old selection no longer matches; let the next step draft afresh.
              patch('forms', { forms: [] });
              if (next.length === 3) { setMood('nod', 500); say('Good. With these I can already tell you who is doing what, and where.'); }
            }} />
        ))}
      </Grid>
      <Q>Should an activity only count when they are really there?</Q>
      <Toggle on={A.geofence === true} onChange={(v) => patch('activities', { geofence: v })}
        label="Yes — check their location against the customer's" hint="The app refuses to start the activity from somewhere else. Useful where visits are being claimed but not made." />
    </>
  );
}

// ── Custom forms ─────────────────────────────────────────────────────────────

const QTYPE_LABEL: Record<string, string> = { short_text: 'Short answer', long_text: 'Long answer', number: 'Number', phone: 'Phone', dropdown: 'Pick from a list', radio: 'Pick one', checkbox: 'Tick all that apply', yes_no: 'Yes / no', rating: 'Rating', image: 'Photo', location: 'Location', signature: 'Signature' };

export function Forms({ state, answers, patch, say, setMood, setBusy }: StepProps) {
  const F = answers.forms ?? {};
  const [drafting, setDrafting] = useState(false);
  const [open, setOpen] = useState(0);
  const picked = answers.activities?.selected ?? [];

  useEffect(() => {
    if (!picked.length) { say('You did not pick any activities, so there are no forms to build yet. You can add them later from Form Builder.'); return; }
    if (F.forms?.length) { say(`${F.forms.length} ${F.forms.length === 1 ? 'form is' : 'forms are'} ready. Open one to see what your team will be asked.`); return; }
    let alive = true;
    setDrafting(true); setBusy(true); setMood('think'); say('Writing a short form for each activity you picked.');
    onboardingApi.draftForms()
      .then((d) => {
        if (!alive) return;
        patch('forms', { forms: d.forms.map((f) => ({ ...f, enabled: true, questions: f.questions.map((q) => ({ ...q, enabled: true })) })), draft_source: d.source, require_gps: F.require_gps ?? true, require_photo: F.require_photo ?? false });
        setMood('cheer', 1800);
        say(`<b>${d.forms.length} ${d.forms.length === 1 ? 'form' : 'forms'}</b> drafted, one for each activity. Use them as they are, or edit the questions.`);
      })
      .catch((e) => { if (alive) say(onboardingError(e, 'I could not draft the forms just now. You can build them in Form Builder later.')); })
      .finally(() => { if (alive) { setDrafting(false); setBusy(false); } });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const mode: DraftMode = F.mode ?? 'as_is';
  const editing = mode === 'edit';
  const forms = F.forms ?? [];
  const setForm = (i: number, next: Partial<DraftForm>) => patch('forms', { forms: forms.map((f, k) => (k === i ? { ...f, ...next } : f)) });
  const setQuestion = (i: number, k: number, next: Partial<DraftQuestion>) => setForm(i, { questions: forms[i].questions.map((q, n) => (n === k ? { ...q, ...next } : q)) });
  const activityLabel = (id: string) => state.catalogue.activities.find((a) => a.id === id)?.label ?? id;
  const choose = (m: DraftMode) => {
    patch('forms', { mode: m });
    say(m === 'edit' ? 'Open a form and change what it asks: reword a question, pick the kind of answer, mark it required, add your own or remove one.' : 'Good. I will publish them exactly as shown. You can change any form later in Form Builder.');
  };
  const count = (f: DraftForm) => f.questions.filter((q) => q.enabled !== false && q.label.trim()).length;

  return (
    <>
      <Heading title="The forms your team fills in.">One short form per activity. Here is what they are, and why they are worth having.</Heading>
      <Explain title="What a form is, and how to use it">
        A <b>form</b> is the handful of questions someone answers on their phone when they finish an activity — who they met, what was ordered, a photo of the shelf.
        <ul style={{ margin: '7px 0 0', paddingLeft: 18 }}>
          <li><b>It replaces the evening phone call.</b> The answers reach you within minutes, already sorted by person, place and day.</li>
          <li><b>It is proof.</b> A photo, a signature and the GPS stamp show the visit happened, and where.</li>
          <li><b>It becomes your reports.</b> Every question is a column you can filter, total and export — so ask for what you would actually read.</li>
        </ul>
      </Explain>
      {drafting && <KiniWorking lines={['Looking at what your team does', 'Writing the questions', 'Keeping each one under a minute']} />}
      {!drafting && !picked.length && <p style={{ fontSize: 13.5, color: T.dim }}>No activities picked, so nothing to build here. Go back a step to choose some, or carry on.</p>}
      {!drafting && forms.length > 0 && <DraftChoice mode={mode} onChange={choose} noun="forms" />}
      {!drafting && forms.map((f, i) => {
        const isOpen = open === i;
        const on = f.enabled !== false;
        // "As it is" shows what will be published, so a form the admin switched off is not listed.
        if (!editing && !on) return null;
        return (
          <div key={f.activity} data-testid="form-card" className="kini-enter" style={{ border: `1.5px solid ${isOpen ? T.red : T.border}`, borderRadius: T.radius.lg, marginBottom: 9, background: T.card, overflow: 'hidden', opacity: on ? 1 : 0.55 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 13px' }}>
              {editing && <input type="checkbox" aria-label={`Use the ${f.title} form`} checked={on} onChange={(e) => setForm(i, { enabled: e.target.checked })} style={{ accentColor: 'var(--red)', width: 16, height: 16 }} />}
              <button type="button" onClick={() => setOpen(isOpen ? -1 : i)} aria-expanded={isOpen} style={{ flex: 1, textAlign: 'left', background: 'none', border: 0, cursor: 'pointer', fontFamily: 'inherit', color: T.text, minWidth: 0 }}>
                <b style={{ fontFamily: T.heading, fontSize: 14.5 }}>{f.title || 'Untitled form'}</b>
                <span style={{ display: 'block', fontSize: 12.5, color: T.dim }}>For {activityLabel(f.activity).toLowerCase()} · {count(f)} {count(f) === 1 ? 'question' : 'questions'} · {f.description}</span>
              </button>
              <span aria-hidden style={{ color: T.mute, fontSize: 12 }}>{isOpen ? 'Hide' : 'Show'}</span>
            </div>
            {isOpen && !editing && (
              <div style={{ borderTop: `1px solid ${T.border}`, padding: '10px 13px', background: T.panel }}>
                {f.questions.filter((q) => q.enabled !== false && q.label.trim()).map((q, k) => (
                  <div key={`${q.label}-${k}`} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '5px 0', fontSize: 13.5 }}>
                    <span style={{ color: T.mute, fontFamily: T.mono, fontSize: 11, width: 16 }}>{k + 1}</span>
                    <span style={{ minWidth: 0 }}>{q.label}{q.is_required ? <span style={{ color: T.red }}> *</span> : null}</span>
                    <span style={tag}>{QTYPE_LABEL[needsOptions(q.qtype, q.options) ? 'short_text' : q.qtype] ?? q.qtype}</span>
                  </div>
                ))}
              </div>
            )}
            {isOpen && editing && (
              <div data-testid="form-editor" style={{ borderTop: `1px solid ${T.border}`, padding: '10px 13px', background: T.panel }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 12.5, color: T.dim, marginBottom: 8, flexWrap: 'wrap' }}>
                  Form name
                  <input aria-label={`Name of form ${i + 1}`} value={f.title} onChange={(e) => setForm(i, { title: e.target.value })} style={{ ...inputStyle, flex: '1 1 200px', fontSize: 13.5, padding: '7px 9px' }} />
                </label>
                {f.questions.map((q, k) => {
                  const choice = q.qtype === 'dropdown' || q.qtype === 'radio' || q.qtype === 'checkbox';
                  return (
                    <div key={k} data-testid="question-row" style={{ ...editRow, opacity: q.enabled !== false ? 1 : 0.55 }}>
                      <input type="checkbox" aria-label={`Ask: ${q.label || `question ${k + 1}`}`} checked={q.enabled !== false} onChange={(e) => setQuestion(i, k, { enabled: e.target.checked })} style={tick} />
                      <input aria-label={`Question ${k + 1}`} value={q.label} onChange={(e) => setQuestion(i, k, { label: e.target.value })} placeholder="What do you want to ask?" style={{ ...inputStyle, flex: '2 1 200px', fontSize: 13.5, padding: '7px 9px' }} />
                      <select aria-label={`Question ${k + 1} answer type`} value={q.qtype} onChange={(e) => setQuestion(i, k, { qtype: e.target.value })} style={{ ...inputStyle, flex: '1 1 140px', fontSize: 13.5, padding: '7px 9px' }}>
                        {Object.entries(QTYPE_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                      </select>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, color: T.dim, whiteSpace: 'nowrap' }}>
                        <input type="checkbox" aria-label={`Question ${k + 1} is required`} checked={q.is_required} onChange={(e) => setQuestion(i, k, { is_required: e.target.checked })} style={{ accentColor: 'var(--red)' }} /> Required
                      </label>
                      <RemoveButton label={`Remove question ${k + 1}`} onClick={() => setForm(i, { questions: f.questions.filter((_, n) => n !== k) })} />
                      {choice && <OptionsInput label={`Question ${k + 1} options`} value={q.options} onChange={(o) => setQuestion(i, k, { options: o })} />}
                      {choice && needsOptions(q.qtype, q.options) && <small style={hintLine}>Add at least two options, separated by commas. Until then this is asked as a short answer.</small>}
                    </div>
                  );
                })}
                {f.questions.length < 12 && (
                  <button type="button" onClick={() => setForm(i, { questions: [...f.questions, { label: '', qtype: 'short_text', is_required: false, enabled: true }] })} style={{ ...btnGhost, fontSize: 12.5, padding: '6px 12px', marginTop: 4 }}>Add a question</button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {!drafting && forms.length > 0 && (
        <>
          <Q>On every form</Q>
          <Toggle on={F.require_gps !== false} onChange={(v) => patch('forms', { require_gps: v })} label="Stamp where it was filled in" hint="Recorded automatically; your team does nothing extra." />
          <Toggle on={F.require_photo === true} onChange={(v) => patch('forms', { require_photo: v })} label="Always require a photo" hint="Even on forms that do not ask for one." />
        </>
      )}
    </>
  );
}

// ── Attendance ───────────────────────────────────────────────────────────────

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function Field({ answers, patch, say, setMood }: StepProps) {
  const F = answers.field ?? {};
  useEffect(() => {
    if (!F.shift_start) patch('field', { shift_start: '09:30', shift_end: '18:30', grace_minutes: 15, weekly_off: [0], selfie_required: true, allow_offline_checkin: true, work_style: 'beats' });
    say('Shift times decide who counts as late. Set what is true today — every one of these can be tuned later.');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Heading title="How does the working day run?">This sets up attendance on the app — when a check-in is on time, and what it takes to make one.</Heading>
      <Q>Working hours</Q>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="time" aria-label="Shift starts" value={F.shift_start ?? '09:30'} onChange={(e) => patch('field', { shift_start: e.target.value })} style={inputStyle} />
        <span style={{ color: T.dim, fontSize: 13.5 }}>to</span>
        <input type="time" aria-label="Shift ends" value={F.shift_end ?? '18:30'} onChange={(e) => patch('field', { shift_end: e.target.value })} style={inputStyle} />
      </div>
      <Q hint="Checking in within this window still counts as on time.">How much leeway in the morning?</Q>
      <Chips>{[0, 10, 15, 30].map((g) => <Chip key={g} on={(F.grace_minutes ?? 15) === g} onClick={() => patch('field', { grace_minutes: g })}>{g === 0 ? 'None' : `${g} minutes`}</Chip>)}</Chips>
      <Q>Weekly off</Q>
      <Chips>{DAYS.map((d, i) => <Chip key={d} on={(F.weekly_off ?? [0]).includes(i)} onClick={() => patch('field', { weekly_off: toggleIn(F.weekly_off ?? [0], i) })}>{d}</Chip>)}</Chips>
      <Q>At check-in</Q>
      <Toggle on={F.selfie_required !== false} onChange={(v) => patch('field', { selfie_required: v })} label="Ask for a selfie" hint="The simplest proof that the right person checked in." />
      <Toggle on={F.allow_offline_checkin === true} onChange={(v) => patch('field', { allow_offline_checkin: v })} label="Allow check-in without network" hint="It is saved on the phone and sent when signal returns. Worth having where coverage is patchy." />
      <Q>Their day is mostly</Q>
      <Grid>
        {([['beats', 'Fixed beats', 'The same customers on set days'], ['free', 'Free movement', 'They decide who to visit'], ['mixed', 'A bit of both', 'A plan, plus new calls']] as const).map(([k, title, hint]) => (
          <OptionCard key={k} on={F.work_style === k} title={title} hint={hint} onClick={() => { patch('field', { work_style: k }); setMood('nod', 500); }} />
        ))}
      </Grid>
    </>
  );
}

// ── Supply chain ─────────────────────────────────────────────────────────────

export function Supply({ answers, patch, say, setMood }: StepProps) {
  const S = answers.supply ?? {};
  useEffect(() => { say('Three ways goods usually reach the customer. Pick the one that is most of your volume.'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Heading title="How do your goods reach the customer?">So I understand your orders, and can talk about them the way you do.</Heading>
      <Q>You sell through</Q>
      <Grid>
        {([['distributors', 'Distributors', 'They supply the retailers'], ['dealers', 'Dealers direct', 'The dealer is your customer'], ['van', 'Van sales', 'Stock travels on the vehicle']] as const).map(([k, title, hint]) => (
          <OptionCard key={k} on={S.channel === k} title={title} hint={hint} onClick={() => { patch('supply', { channel: k }); setMood('nod', 500); }} />
        ))}
      </Grid>
      <Q hint="Zero if you are paid on delivery.">How many days of credit do you usually give?</Q>
      <Num id="ob-credit" value={S.credit_days} onChange={(n) => patch('supply', { credit_days: n })} suffix="days" />
      <Q>Do you keep your books in Tally?</Q>
      <Chips>
        <Chip on={S.uses_tally === true} onClick={() => patch('supply', { uses_tally: true })}>Yes</Chip>
        <Chip on={S.uses_tally === false} onClick={() => patch('supply', { uses_tally: false })}>No</Chip>
      </Chips>
      <p style={{ fontSize: 12.5, color: T.dim, marginTop: 14, maxWidth: '62ch' }}>
        Your products, price lists and distributors are added from the Distribution menu once you are in{S.uses_tally ? ' — and the Tally connector there keeps orders and ledgers in step' : ''}. I will point you to it at the end.
      </p>
    </>
  );
}

// ── Expenses ─────────────────────────────────────────────────────────────────

const EXPENSE_CATS: Array<[string, string]> = [['travel', 'Travel'], ['food', 'Food'], ['lodging', 'Stay'], ['fuel', 'Fuel'], ['toll', 'Tolls & parking'], ['misc', 'Other']];

export function Expenses({ answers, patch, say }: StepProps) {
  const E = answers.expenses ?? {};
  useEffect(() => {
    if (E.categories === undefined) patch('expenses', { categories: ['travel', 'food'], mileage_rate: 9, receipt_over: 500, auto_approve_under: 300, submit_within_days: 30, enforcement: 'flag' });
    say('Small claims approving themselves saves your managers hours a week. Draw the line wherever you are comfortable.');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Heading title="What do you reimburse?">I will turn this into a policy that checks every claim before a person has to.</Heading>
      <Q>Your team claims for</Q>
      <Chips>{EXPENSE_CATS.map(([k, label]) => <Chip key={k} on={(E.categories ?? []).includes(k)} onClick={() => patch('expenses', { categories: toggleIn(E.categories, k) })}>{label}</Chip>)}</Chips>
      <Q hint="Zero if you do not pay by the kilometre.">Travel on their own vehicle</Q>
      <Num id="ob-rate" value={E.mileage_rate} onChange={(n) => patch('expenses', { mileage_rate: n })} prefix="₹" suffix="per km" />
      <Q>A receipt is needed</Q>
      <Num id="ob-receipt" value={E.receipt_over} onChange={(n) => patch('expenses', { receipt_over: n })} prefix="above ₹" />
      <Q hint="Anything under this is approved without anyone looking.">Approve automatically</Q>
      <Num id="ob-auto" value={E.auto_approve_under} onChange={(n) => patch('expenses', { auto_approve_under: n })} prefix="under ₹" />
      <Q hint="Leave at zero for no deadline.">A claim must be filed within</Q>
      <Num id="ob-days" value={E.submit_within_days} onChange={(n) => patch('expenses', { submit_within_days: n })} suffix="days of the spend" />
      <Q>When a claim breaks the policy</Q>
      <Grid>
        <OptionCard on={(E.enforcement ?? 'flag') === 'flag'} title="Flag it" hint="It goes through, marked for the approver to see" onClick={() => patch('expenses', { enforcement: 'flag' })} />
        <OptionCard on={E.enforcement === 'block'} title="Stop it" hint="It cannot be submitted until it is within policy" onClick={() => patch('expenses', { enforcement: 'block' })} />
      </Grid>
    </>
  );
}

// ── Insights ─────────────────────────────────────────────────────────────────

export function Insights({ state, answers, patch, say, setMood }: StepProps) {
  const I = answers.insights ?? {};
  const groups = [
    state.modules.lead_management ? { key: 'crm' as const, label: 'Lead management', tiles: crmTiles().map((w) => ({ id: w.type as string, title: w.title, description: w.description })) } : null,
    canPinFieldTiles(state.modules) ? { key: 'ffm' as const, label: 'Field force', tiles: ffmTiles().map((w) => ({ id: w.type as string, title: w.title, description: w.description })) } : null,
  ].filter((g): g is NonNullable<typeof g> => !!g);
  const chosen = [...(I.crm ?? []).map((id) => ({ id, group: 'crm' })), ...(I.ffm ?? []).map((id) => ({ id, group: 'ffm' }))];
  const titleOf = (id: string) => groups.flatMap((g) => g.tiles).find((t) => t.id === id)?.title ?? id;
  useEffect(() => { say(groups.length ? 'Tap what you would look at first thing in the morning. I will put those on your dashboard.' : 'Your dashboards are ready-made for the modules you have, so there is nothing to choose here.'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Heading title="What do you want to see every morning?">Pick the numbers that matter. Your dashboard assembles below as you choose, and you can rearrange it any time.</Heading>
      {!groups.length && <p style={{ fontSize: 13.5, color: T.dim }}>Nothing to choose for your modules — carry on.</p>}
      {groups.map((g) => (
        <div key={g.key}>
          <Q>{g.label}</Q>
          <Chips>{g.tiles.map((t) => (
            <span key={t.id} title={t.description}>
              <Chip on={(I[g.key] ?? []).includes(t.id)} onClick={() => {
                const next = toggleIn(I[g.key], t.id);
                patch('insights', { [g.key]: next });
                if (chosen.length + 1 === 3) { setMood('nod', 500); say('Good picks. Three to six is the sweet spot — enough to steer by, few enough to read.'); }
              }}>{t.title}</Chip>
            </span>
          ))}</Chips>
        </div>
      ))}
      {groups.length > 0 && (
        <>
          <Q>Your dashboard</Q>
          <div data-testid="insight-preview" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))', gap: 7, minHeight: 70, padding: 9, background: T.panel, border: `1px solid ${T.border}`, borderRadius: T.radius.lg }}>
            {!chosen.length && <div style={{ gridColumn: '1 / -1', textAlign: 'center', color: T.mute, fontSize: 12.5, alignSelf: 'center' }}>Nothing picked yet</div>}
            {chosen.map((c, k) => <PreviewTile key={`${c.group}-${c.id}`} title={titleOf(c.id)} delay={k * 40} />)}
          </div>
        </>
      )}
    </>
  );
}

/** A placeholder tile for the preview. The line is decoration, not data — the real chart fills in once there is some. */
function PreviewTile({ title, delay }: { title: string; delay: number }) {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) % 997;
  let d = `M0 ${10 + (h % 6)}`;
  for (let x = 1; x <= 8; x++) d += ` L${x * 12.5} ${4 + ((h * (x + 3)) % 13)}`;
  return (
    <div className="kini-pop" style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 9, padding: '7px 8px 5px', minWidth: 0, animationDelay: `${delay}ms` }}>
      <small style={{ display: 'block', fontSize: 10.5, color: T.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</small>
      <svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden style={{ display: 'block', width: '100%', height: 22, marginTop: 4 }}>
        <path d={d} fill="none" stroke="var(--red)" strokeWidth={1.6} strokeLinecap="round" />
      </svg>
    </div>
  );
}
