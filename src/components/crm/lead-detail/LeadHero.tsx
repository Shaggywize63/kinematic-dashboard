'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowRightLeft, CalendarDays, ChevronDown, Link2, Megaphone, MoreHorizontal, Pencil, Phone, RefreshCw, RotateCcw, Search, Sparkles, Tag, Trash2, User, UserPlus, XCircle } from 'lucide-react';
import { crmAi } from '../../../lib/crmApi';
import type { LeadRoutingCandidate } from '../../../types/crm';
import { formatINRCompact } from '../../../lib/formatCurrency';
import { isStructuredLead, leadPersonName, leadPersonTitle } from '../../../lib/leadHeader';
import type { FieldHelpers } from '../../../lib/crmFieldOverrides';
import type { LeadStatusOption } from '../../../lib/crmLeadStatuses';
import { isValidWaPhone, waLink } from '../../../lib/whatsapp';
import { callComposerUrl, dialableNumber } from '../shared/CallButton';
import { WA_PATH } from '../shared/WhatsAppButton';
import InlineEditText from '../InlineEditText';
import LeadAvatar from '../leads/LeadAvatar';
import { IndustryBadge } from '../spark/IndustrySelect';
import LeadIdentityStrip from '../spark/LeadIdentityStrip';
import type { LeadIdentitySource } from '../../../lib/leadStructure';
import { isB2bClientActive } from '../../../lib/b2bClient';
import { LEAD_TYPE_DEFAULT_LABEL, leadTypeLabel } from '../../../lib/leadType';
import { Avatar, Badge, Button, Card, IconButton, T, buttonStyle } from '../../ui';
import StatusControl from './StatusControl';
import { fmtDate, fmtIST } from './format';
import { menuItemStyle, menuPanelStyle, useDismiss } from './useDismiss';
import type { LifecycleLead, UserOption } from './types';

export interface LeadHeroProps {
  lead: LifecycleLead;
  fullName: string;
  /** Title · company (or city, country) — already gated through the field overrides. */
  subtitle: string;
  /** The client's own name for this lead's segment ("Dealer" / "Farmers" / B2B / B2C). */
  segment: string;
  isB2C: boolean;
  fields: FieldHelpers;
  /** The settings round-trip has finished: gated rows that are not hidden by default (Lead type) wait for it. */
  settingsLoaded?: boolean;
  leadStatuses: LeadStatusOption[] | null;
  closed: { converted: boolean; unqualified: boolean; lost: boolean };
  narrow: boolean;
  canEdit: boolean;
  /** Assign menu: not own-scope, and the client's admin-only rule allows this viewer. */
  canAssign: boolean;
  /**
   * Is the viewer an admin for owner assignment? Lets them keep an owner control even when the
   * field overrides hide `lead.owner_id` — see the owner block below.
   */
  ownerAdmin?: boolean;
  users: UserOption[];
  usersLoading: boolean;
  onLoadUsers: () => void;
  onAssign: (id: string, name: string) => void;
  onRename: (next: string) => Promise<void>;
  onStatusChange: (next: string) => Promise<void>;
  onEdit: () => void;
  onConvert: () => void;
  converting: boolean;
  onReopen: () => void;
  reopening: boolean;
  onDisqualify: (outcome: 'unqualified' | 'lost') => void;
  onDelete: () => void;
  deleting: boolean;
}

const actionBtn = (variant: 'secondary' | 'primary' = 'secondary'): React.CSSProperties => ({ ...buttonStyle(variant, 'md'), textDecoration: 'none' });

/** Unassigned lead only: asks the AI routing engine (same scorer the "ai" assignment-rule
 *  mode uses) to rank the assignable users, and offers the top pick with its one-line reason.
 *  Reuses the parent's existing users/onLoadUsers/onAssign plumbing — no new data path. */
function SuggestedOwner(p: {
  leadId: string;
  users: UserOption[];
  usersLoading: boolean;
  onLoadUsers: () => void;
  onAssign: (id: string, name: string) => void;
}) {
  const [top, setTop] = useState<LeadRoutingCandidate | null>(null);
  const [loading, setLoading] = useState(true);
  const fetchedRef = useRef(false);

  const askedRef = useRef(false);
  const sawLoadRef = useRef(false);

  // Ask the parent for the assignable users exactly once. The ref matters: `onLoadUsers` is a
  // prop, and if a caller ever hands us one whose identity changes per render, a bare
  // `[p.onLoadUsers]` effect re-fires every render — which is how this panel once drove the lead
  // page into an endless render/request loop.
  useEffect(() => {
    if (askedRef.current) return;
    askedRef.current = true;
    p.onLoadUsers();
  }, [p.onLoadUsers]);

  useEffect(() => {
    if (fetchedRef.current) return;
    if (p.usersLoading) { sawLoadRef.current = true; return; }
    // Before the parent's request starts, `usersLoading` is false and `users` is empty simply
    // because nothing has been asked for yet. Latching on that is what made this panel give up
    // before the list ever arrived, so an empty list only counts as an answer once a load has
    // been seen to run and finish.
    if (p.users.length === 0 && !sawLoadRef.current) return;
    fetchedRef.current = true;
    if (p.users.length === 0) { setLoading(false); return; }
    crmAi.leadRoutingPreview(p.leadId, p.users.map((u) => u.id))
      .then((res) => setTop(res.data?.[0] ?? null))
      .catch(() => setTop(null))
      .finally(() => setLoading(false));
  }, [p.usersLoading, p.users, p.leadId]);

  if (loading) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: T.mute, fontSize: 13 }}>
        <Sparkles size={13} strokeWidth={1.9} aria-hidden />Suggesting owner…
      </span>
    );
  }
  if (!top) return null;
  const name = p.users.find((u) => u.id === top.user_id)?.name || 'Suggested rep';
  return (
    <span
      data-testid="ai-owner-suggestion"
      title={top.reason}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: T.mute, fontSize: 13 }}
    >
      <Sparkles size={13} strokeWidth={1.9} color={T.info} aria-hidden />
      AI suggests <span style={{ color: T.text, fontWeight: 600 }}>{name}</span>
      <button
        type="button"
        onClick={() => p.onAssign(top.user_id, name)}
        className="km-btn"
        data-variant="secondary"
        style={{ padding: '2px 9px', fontSize: 12, height: 24, lineHeight: 1 }}
      >
        Assign
      </button>
    </span>
  );
}

/**
 * Module 3 (cold-lead/ghosting prediction). Starts from the persisted
 * `lead.ghost_risk_score`/`ghost_risk_reason` (kept fresh by a periodic
 * backend sweep — see coldLeadRisk.service.ts), with a "recalculate now"
 * action that calls the same scorer's on-demand preview route for an
 * up-to-the-second number. The preview call is read-only (it doesn't
 * persist), so the refreshed figure shown here is local-only until the next
 * sweep tick writes it back to the lead.
 */
function GhostRiskChip({ leadId, score, reason, closed }: {
  leadId: string; score?: number | null; reason?: string | null; closed: boolean;
}) {
  const [override, setOverride] = useState<{ score: number; reason: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const s = override?.score ?? score;
  const r = override?.reason ?? reason;
  if (closed || s == null) return null;
  const tone = s >= 70 ? 'red' : s >= 40 ? 'warn' : 'ok';
  const text = s >= 70 ? 'High' : s >= 40 ? 'Medium' : 'Low';
  const recalc = async () => {
    setLoading(true);
    try {
      const res = await crmAi.coldLeadRiskPreview(leadId);
      if (res.data) setOverride({ score: res.data.score, reason: res.data.reason });
    } catch {
      // Keep showing the last known (persisted or previously-recalculated) score.
    } finally {
      setLoading(false);
    }
  };
  return (
    <span data-field="ghost_risk" data-testid="ghost-risk-chip" title={r || undefined} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <Badge tone={tone} dot>Ghost risk: {text} · {s}</Badge>
      <button
        type="button"
        onClick={recalc}
        disabled={loading}
        title="Recalculate now"
        aria-label="Recalculate ghost risk"
        style={{ background: 'transparent', border: 'none', padding: 2, cursor: loading ? 'default' : 'pointer', color: T.mute, lineHeight: 0, display: 'inline-flex', opacity: loading ? 0.5 : 1 }}
      >
        <RefreshCw size={12} strokeWidth={1.9} />
      </button>
    </span>
  );
}

export default function LeadHero(p: LeadHeroProps) {
  const { lead, fields } = p;
  const router = useRouter();
  const closedAny = p.closed.converted || p.closed.unqualified || p.closed.lost;
  const phoneShown = !fields.isHidden('phone');
  const dial = phoneShown ? dialableNumber(lead.phone) : null;
  const canWa = phoneShown && isValidWaPhone(lead.phone);
  // Structured (Spark & Ray) lead: the title is the computed `Account · Plant · Department —
  // Requirement` name (same as the list row), with the breadcrumb above it and the person, owner,
  // stage and value riding alongside as chips. The person is never part of the name.
  const structured = isStructuredLead(lead);
  const person = structured ? leadPersonName(lead) : null;
  const personTitle = structured && person ? leadPersonTitle(lead) : null;
  const firstName = (structured ? (person || '') : (lead.first_name || p.fullName)).split(' ')[0];
  const ownerName = lead.owner_name || 'Unassigned';
  // Connected-B2B: the reference number beside the name, and the built-in Lead type (hide / relabel via the field overrides).
  const b2b = isB2bClientActive();
  const showLeadType = b2b && !!p.settingsLoaded && !fields.isHidden('lead_type') && !!leadTypeLabel(lead.lead_type);
  // The identity chain (Account › Plant › Department › Contact › Requirement › Serial › Owner).
  // The strip renders every link including the blank ones, so a gap is visible rather than
  // silently absent — which is the whole point of giving each lead a recognisable identity.
  // `company` can be hidden by the field overrides, so honour that here too.
  const identitySource: LeadIdentitySource = {
    account: fields.isHidden('company') ? '' : (lead.account_name || lead.company || ''),
    plant: lead.site_name,
    department: lead.department,
    contact: person,
    requirement: lead.requirement,
    serial: lead.ref_no,
    owner: lead.owner_name,
  };
  const value = structured && lead.lines_value && lead.lines_value > 0 ? formatINRCompact(lead.lines_value) : null;
  const chip: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, height: 26, padding: '0 10px', borderRadius: 999, border: `1px solid ${T.border}`, background: T.card, color: T.text, fontSize: 12.5, fontWeight: 600, minWidth: 0 };

  return (
    <Card padding={p.narrow ? 16 : 20}>
      <div style={{ display: 'flex', flexDirection: p.narrow ? 'column' : 'row', alignItems: p.narrow ? 'stretch' : 'flex-start', justifyContent: 'space-between', gap: p.narrow ? 14 : 24 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: p.narrow ? 12 : 16, minWidth: 0, flex: 1 }}>
          {!structured && <LeadAvatar lead={lead} size={p.narrow ? 48 : 60} />}
          <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
              {structured ? (
                // Computed from the lead's structure — change it via Edit lead (account / plant / department / requirement).
                <h1 data-testid="lead-title" style={{ margin: 0, fontFamily: T.heading, fontSize: p.narrow ? 19 : 24, fontWeight: 700, letterSpacing: '-0.015em', color: T.text, overflowWrap: 'anywhere', lineHeight: 1.25 }}>{p.fullName}</h1>
              ) : (
                /* Inline per-field edit — change just the name in place. Saves first/last only. */
                <InlineEditText
                  value={p.fullName}
                  ariaLabel="Edit name"
                  displayStyle={{ fontFamily: T.heading, fontSize: p.narrow ? 19 : 24, fontWeight: 700, letterSpacing: '-0.015em', color: T.text, overflowWrap: 'anywhere', lineHeight: 1.2 }}
                  inputStyle={{ fontSize: 20, fontWeight: 700, minWidth: 220 }}
                  onSave={p.onRename}
                />
              )}
              {structured && lead.ref_no && (
                <span data-testid="lead-ref-chip" title="Lead serial — the stable unique reference">
                  <Badge tone="warn" mono style={{ fontWeight: 600, letterSpacing: 0.2 }}>Ref {lead.ref_no}</Badge>
                </span>
              )}
              {!structured && <Badge tone={p.isB2C ? 'neutral' : 'info'}>{p.segment}</Badge>}
              {/* Spark & Ray: the lead's industry, in the same colour the dashboard map uses. */}
              {isB2bClientActive() && !fields.isHidden('industry') && <IndustryBadge name={lead.industry} />}
              {p.closed.converted && <Badge tone="ok" dot>Converted</Badge>}
              {p.closed.unqualified && <Badge tone="warn" dot>Unqualified</Badge>}
              {p.closed.lost && <Badge tone="red" dot>Lost</Badge>}
            </div>
            {/* Imported data can put a whole URL + legal name in "company" — clamp it so it can't push the header around. */}
            {!structured && p.subtitle && (
              <div
                title={p.subtitle.length > 80 ? p.subtitle : undefined}
                style={{ fontSize: 13.5, color: T.dim, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
              >{p.subtitle}</div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px 18px', flexWrap: 'wrap', marginTop: 2, fontSize: 13, color: T.dim }}>
              {person && (
                <span data-testid="lead-person-chip" style={chip} title="Primary (nodal) contact">
                  <User size={13} strokeWidth={1.9} aria-hidden />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {person}{personTitle && !fields.isHidden('title') ? <span style={{ color: T.dim, fontWeight: 500 }}>{` · ${personTitle}`}</span> : null}
                  </span>
                </span>
              )}
              {!fields.isHidden('status') && (
                <StatusControl status={lead.status} custom={p.leadStatuses} onChange={p.onStatusChange} />
              )}
              {/* Owner. Two cases:
                   - The field is visible: the usual row, with Assign for anyone allowed to assign.
                   - The field is HIDDEN by the admin's field overrides: the row goes for the team,
                     exactly as the overrides contract requires — but an admin still has to be able
                     to hand a lead to a teammate, so they keep a "Change owner" control. Hiding the
                     field takes the owner off the FORM; it is not meant to strip an admin of the
                     assign action, and without this exception a client that hides the field has no
                     way to reassign at all. Gated on the confirmed admin profile, so it can never
                     flash up for a rep. */}
              {!fields.isHidden('owner_id') ? (
                <span data-field="owner_id" style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <Avatar name={lead.owner_name || '?'} size={20} />
                  <span style={{ color: T.text }}>{`${fields.labelFor('owner_id', 'Owner')}: ${ownerName}`}</span>
                  {p.canAssign && <AssignMenu users={p.users} loading={p.usersLoading} onOpen={p.onLoadUsers} onPick={p.onAssign} />}
                  {p.canAssign && !lead.owner_id && (
                    <SuggestedOwner leadId={lead.id} users={p.users} usersLoading={p.usersLoading} onLoadUsers={p.onLoadUsers} onAssign={p.onAssign} />
                  )}
                </span>
              ) : p.ownerAdmin && p.canAssign ? (
                <span
                  data-testid="owner-admin-assign"
                  title="The Owner field is hidden for your team, but you can reassign this lead as an admin."
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}
                >
                  <Avatar name={lead.owner_name || '?'} size={20} />
                  <span style={{ color: T.text }}>{`Owner: ${ownerName}`}</span>
                  <AssignMenu users={p.users} loading={p.usersLoading} onOpen={p.onLoadUsers} onPick={p.onAssign} label="Change owner" />
                  {!lead.owner_id && (
                    <SuggestedOwner leadId={lead.id} users={p.users} usersLoading={p.usersLoading} onLoadUsers={p.onLoadUsers} onAssign={p.onAssign} />
                  )}
                </span>
              ) : null}
              <GhostRiskChip leadId={lead.id} score={lead.ghost_risk_score} reason={lead.ghost_risk_reason} closed={closedAny} />
              {value && (
                <span data-testid="lead-value-chip" style={chip} title="Total of the requirement's product lines">{value}</span>
              )}
              {showLeadType && (
                <span data-field="lead_type" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Tag size={13} strokeWidth={1.9} aria-hidden />{fields.labelFor('lead_type', LEAD_TYPE_DEFAULT_LABEL)} <span style={{ color: T.text, fontWeight: 600 }}>{leadTypeLabel(lead.lead_type)}</span></span>
              )}
              {!fields.isHidden('source_id') && lead.source_name && (
                <span data-field="source_id" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Megaphone size={13} strokeWidth={1.9} aria-hidden />{fields.labelFor('source_id', 'Source')} <span style={{ color: T.text, fontWeight: 600 }}>{lead.source_name}</span></span>
              )}
              <span title={fmtIST(lead.created_at)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><CalendarDays size={13} strokeWidth={1.9} aria-hidden />Added <span style={{ color: T.text, fontWeight: 600 }}>{fmtDate(lead.created_at)}</span></span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0, justifyContent: p.narrow ? 'flex-start' : 'flex-end' }}>
          {dial && (
            <a
              href={`tel:${dial}`}
              className="km-btn"
              data-variant="secondary"
              title="Call and log the activity"
              // Same behaviour as the Call button everywhere else: dial, then land in the pre-filled "log this call" composer.
              onClick={() => window.setTimeout(() => router.push(callComposerUrl({ subject: `Call with ${person || p.fullName}`, leadId: lead.id })), 50)}
              style={actionBtn()}
            >
              <Phone size={15} strokeWidth={1.8} color="var(--ok)" aria-hidden />Call
            </a>
          )}
          {canWa && (
            <a
              href={waLink(lead.phone!, `Hi ${firstName}, `)}
              target="_blank"
              rel="noopener noreferrer"
              className="km-btn"
              data-variant="secondary"
              title="Open in WhatsApp"
              style={actionBtn()}
            >
              <svg width={15} height={15} viewBox="0 0 24 24" fill="#25D366" aria-hidden><path d={WA_PATH} /></svg>WhatsApp
            </a>
          )}
          {closedAny ? (
            <Button variant="primary" onClick={p.onReopen} disabled={p.reopening} icon={<RotateCcw size={15} strokeWidth={1.8} />}>
              {p.reopening ? 'Re-opening…' : 'Re-open lead'}
            </Button>
          ) : (
            <Button variant="primary" onClick={p.onConvert} disabled={p.converting} icon={<ArrowRightLeft size={15} strokeWidth={1.8} />}>
              {p.converting ? 'Converting…' : 'Convert'}
            </Button>
          )}
          {p.canEdit && (
            <IconButton label="Edit lead" onClick={p.onEdit} style={{ border: `1px solid ${T.borderStrong}`, background: T.card, color: T.text, width: 34, height: 34 }}>
              <Pencil size={15} strokeWidth={1.8} />
            </IconButton>
          )}
          <MoreMenu
            closed={closedAny}
            deleting={p.deleting}
            onDisqualify={p.onDisqualify}
            onDelete={p.onDelete}
          />
        </div>
      </div>
      {structured && <LeadIdentityStrip source={identitySource} variant="detail" style={{ marginTop: 14 }} />}
    </Card>
  );
}

/** Owner picker. The trigger reads "Assign" (the admin-only-owner rule hides this whole control from reps). */
function AssignMenu({ users, loading, onOpen, onPick, label = 'Assign' }: { users: UserOption[]; loading: boolean; onOpen: () => void; onPick: (id: string, name: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const close = useCallback(() => { setOpen(false); setQ(''); }, []);
  useDismiss(ref, open, close);
  const searchable = users.length > 7;
  useEffect(() => { if (open && searchable) searchRef.current?.focus(); }, [open, searchable]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? users.filter((u) => u.name.toLowerCase().includes(needle)) : users;
  }, [users, q]);

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => { setOpen((o) => !o); onOpen(); }}
        className="km-btn"
        data-variant="ghost"
        style={{ ...buttonStyle('ghost', 'sm'), height: 24, padding: '0 6px', gap: 3, color: T.red }}
      >
        <UserPlus size={13} strokeWidth={1.8} aria-hidden />{label}<ChevronDown size={12} strokeWidth={2} aria-hidden />
      </button>
      {open && (
        <div role="menu" style={{ ...menuPanelStyle, left: 0, minWidth: 232, maxHeight: 320, overflowY: 'auto' }}>
          {searchable && (
            <div style={{ position: 'relative', padding: 4 }}>
              <Search size={13} strokeWidth={1.8} aria-hidden style={{ position: 'absolute', left: 14, top: 14, color: T.mute }} />
              <input
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search teammates…"
                aria-label="Search teammates"
                className="km-input"
                style={{ width: '100%', height: 32, paddingLeft: 30, borderRadius: 6, border: `1px solid ${T.border}`, background: T.field, color: T.text, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box' }}
              />
            </div>
          )}
          {loading && <div style={{ padding: '8px 10px', fontSize: 12.5, color: T.dim }}>Loading users…</div>}
          {!loading && list.length === 0 && <div style={{ padding: '8px 10px', fontSize: 12.5, color: T.dim }}>{users.length === 0 ? 'No users found' : 'No match'}</div>}
          {list.map((u) => (
            <button key={u.id} type="button" role="menuitem" className="km-navrow" style={menuItemStyle} onClick={() => { close(); onPick(u.id, u.name); }}>
              <Avatar name={u.name} size={20} />{u.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Overflow: the rarely-used and destructive actions, out of the way of the primary ones. */
function MoreMenu({ closed, deleting, onDisqualify, onDelete }: { closed: boolean; deleting: boolean; onDisqualify: (o: 'unqualified' | 'lost') => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  const run = (fn: () => void) => () => { setOpen(false); fn(); };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(window.location.href.split('#')[0].split('?')[0]); toast.success('Link copied'); }
    catch { toast.error('Could not copy the link'); }
  };
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <IconButton label="More actions" onClick={() => setOpen((o) => !o)} active={open} aria-haspopup="menu" aria-expanded={open} style={{ width: 34, height: 34, border: `1px solid ${T.border}` }}>
        <MoreHorizontal size={17} strokeWidth={1.8} />
      </IconButton>
      {open && (
        <div role="menu" style={{ ...menuPanelStyle, right: 0, minWidth: 210 }}>
          <button type="button" role="menuitem" className="km-navrow" style={menuItemStyle} onClick={run(copyLink)}>
            <Link2 size={15} strokeWidth={1.8} color="var(--dim)" aria-hidden />Copy link
          </button>
          {!closed && (
            <>
              <button type="button" role="menuitem" className="km-navrow" style={menuItemStyle} onClick={run(() => onDisqualify('unqualified'))}>
                <XCircle size={15} strokeWidth={1.8} color="var(--warn)" aria-hidden />Mark unqualified
              </button>
              <button type="button" role="menuitem" className="km-navrow" style={menuItemStyle} onClick={run(() => onDisqualify('lost'))}>
                <XCircle size={15} strokeWidth={1.8} color="var(--red)" aria-hidden />Mark lost
              </button>
            </>
          )}
          <div role="separator" style={{ height: 1, background: T.border, margin: '4px 0' }} />
          <button type="button" role="menuitem" className="km-navrow" style={{ ...menuItemStyle, color: T.red }} disabled={deleting} onClick={run(onDelete)}>
            <Trash2 size={15} strokeWidth={1.8} aria-hidden />{deleting ? 'Deleting…' : 'Delete lead'}
          </button>
        </div>
      )}
    </div>
  );
}
