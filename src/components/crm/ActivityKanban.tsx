'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { DndContext, useDroppable, useDraggable, type DragEndEvent, PointerSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core';
import { CalendarClock, Hand, Link2 } from 'lucide-react';
import type { Activity } from '../../types/crm';
import OwnerAvatar from './shared/OwnerAvatar';
import { ActivityTypeIcon } from './shared/ActivityTypeIcon';
import LogoSpinner from '../shared/LogoSpinner';
import { T, cardStyle } from '../ui';

/**
 * Activities as a drag-and-drop board, one column per status — the third
 * view alongside the stacked list and the cards grid (Table / Cards /
 * Kanban on the toolbar's LayoutModeToggle).
 *
 * The board does NOT own the status change. Dropping a card calls `onMove`,
 * which the page wires to its existing `updateStatus` — the single place
 * that stamps / clears `completed_at` and, for Spark & Ray, opens the
 * Outcome dialog instead of writing `completed` straight away. Duplicating
 * that here is how the board and the list would drift apart, so `onMove`
 * reports back whether the move actually landed and the card springs back
 * when it didn't (a cancelled Outcome dialog, a failed request).
 */

export interface ActivityKanbanColumn { value: string; label: string; color: string }

/**
 * The four canonical columns. Colours match the status pill in the list
 * renderer so one activity reads the same in either view.
 */
export const ACTIVITY_KANBAN_COLUMNS: ActivityKanbanColumn[] = [
  { value: 'open',        label: 'Open',        color: 'var(--primary)' },
  { value: 'in_progress', label: 'In Progress', color: '#f59e0b' },
  { value: 'completed',   label: 'Completed',   color: '#10b981' },
  { value: 'cancelled',   label: 'Cancelled',   color: 'var(--text-dim)' },
];

/**
 * The status to DISPLAY for an activity: the `status` column when set,
 * else the legacy "has completed_at" inference. `crm_activities.status`
 * was added after the table shipped, so older rows carry null and would
 * otherwise read as having no status at all.
 */
export function activityStatus(a: Activity): string {
  return ((a as unknown as { status?: string | null }).status) || (a.completed_at ? 'completed' : 'open');
}

/**
 * Which COLUMN an activity belongs in. Distinct from activityStatus
 * because the board has four buckets while the column can hold anything:
 * `done` is a historical synonym for completed (the list's pill colours it
 * that way too), and a value outside the canonical set — including the
 * never-assigned ones the `unset` filter exists to find — files under Open
 * rather than vanishing from every column.
 */
export function activityColumn(a: Activity): string {
  const s = activityStatus(a);
  if (s === 'completed' || s === 'done') return 'completed';
  if (s === 'in_progress') return 'in_progress';
  if (s === 'cancelled') return 'cancelled';
  return 'open';
}

function isOverdue(a: Activity): boolean {
  return !!a.due_at && !a.completed_at && new Date(a.due_at) < new Date();
}

function linkedRecord(a: Activity): { href: string; label: string } | null {
  const r = a as unknown as Record<string, string | null | undefined>;
  if (a.lead_id) return { href: `/dashboard/crm/leads/${a.lead_id}`, label: r.lead_name || 'Lead' };
  if (a.contact_id) return { href: `/dashboard/crm/contacts/${a.contact_id}`, label: r.contact_name || 'Contact' };
  if (a.deal_id) return { href: `/dashboard/crm/deals/${a.deal_id}`, label: r.deal_name || 'Deal' };
  if (a.account_id) return { href: `/dashboard/crm/accounts/${a.account_id}`, label: r.account_name || 'Account' };
  return null;
}

function StatusColumn({
  column, activities, labelFor,
}: {
  column: ActivityKanbanColumn;
  activities: Activity[];
  labelFor: (slug: string) => string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.value });
  return (
    <div
      ref={setNodeRef}
      className="kanban-column"
      data-testid={`activity-kanban-column-${column.value}`}
      style={{
        ...cardStyle,
        background: isOver ? T.infoWash : T.card,
        borderColor: isOver ? T.info : T.border,
        padding: 10,
        minWidth: 260,
        maxWidth: 280,
        flex: '1 1 260px',
        display: 'flex',
        flexDirection: 'column',
        maxHeight: '70vh',
        scrollSnapAlign: 'start',
        transition: 'background .12s ease, border-color .12s ease',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10, padding: '4px 4px 8px', borderBottom: `1px solid ${T.border}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: column.color, flexShrink: 0 }} />
          <span style={{ fontSize: 13.5, fontWeight: 600, color: T.text, wordBreak: 'break-word', lineHeight: 1.3 }}>{column.label}</span>
        </div>
        <span
          data-testid={`activity-kanban-count-${column.value}`}
          style={{ fontFamily: T.mono, fontSize: 11.5, color: T.dim, background: T.raised, borderRadius: 999, padding: '1px 8px', flexShrink: 0, lineHeight: '18px' }}
        >
          {activities.length}
        </span>
      </div>
      <div style={{ overflowY: 'auto', flex: 1 }}>
        {activities.map((a) => <DraggableActivityCard key={a.id} activity={a} labelFor={labelFor} />)}
        {activities.length === 0 && (
          <div style={{ padding: '18px 8px', textAlign: 'center', fontSize: 12.5, color: T.mute, border: `1px dashed ${T.border}`, borderRadius: T.radius.md }}>
            Drop an activity here
          </div>
        )}
      </div>
    </div>
  );
}

function DraggableActivityCard({ activity, labelFor }: { activity: Activity; labelFor: (slug: string) => string }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: activity.id });
  const overdue = isOverdue(activity);
  const linked = linkedRecord(activity);
  const style: React.CSSProperties = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    opacity: isDragging ? 0.5 : 1,
  };
  const fmtDue = (iso: string) => new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <div ref={setNodeRef} style={style}>
      <div
        {...listeners}
        {...attributes}
        data-testid="activity-kanban-card"
        style={{
          background: T.raised,
          border: `1px solid ${overdue ? '#ef4444' : T.border}`,
          borderRadius: T.radius.md,
          padding: '10px 12px',
          marginBottom: 8,
          cursor: 'grab',
        }}
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', minWidth: 0 }}>
          <span style={{ lineHeight: 1, display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
            <ActivityTypeIcon
              type={activity.type}
              size={20}
              date={activity.due_at || activity.completed_at}
              completed={!!activity.completed_at}
            />
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, color: T.text, minWidth: 0, wordBreak: 'break-word', lineHeight: 1.35 }}>
            {activity.subject || labelFor(activity.type)}
          </span>
        </div>

        {activity.due_at && (
          <div style={{ fontSize: 12, color: overdue ? '#ef4444' : T.dim, marginTop: 7, display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <CalendarClock aria-hidden size={12} strokeWidth={2} style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
              {fmtDue(activity.due_at)}{overdue ? ' · overdue' : ''}
            </span>
          </div>
        )}

        {linked && (
          <div style={{ fontSize: 12, color: T.dim, marginTop: 4, display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <Link2 aria-hidden size={12} strokeWidth={2} style={{ flexShrink: 0 }} />
            {/* The card itself is the drag handle, so a nested link would start a
                drag on mousedown and never fire its click — stopPropagation on the
                pointer events keeps "open the linked record" working. */}
            <Link
              href={linked.href}
              className="km-entity-link"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
              title={`Open ${linked.label}`}
            >
              {linked.label}
            </Link>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, gap: 8 }}>
          <span style={{ fontSize: 11.5, color: T.mute, textTransform: 'uppercase', letterSpacing: 0.4, fontWeight: 700 }}>
            {labelFor(activity.type)}
          </span>
          <OwnerAvatar name={activity.owner_name} size={22} />
        </div>
      </div>
    </div>
  );
}

export default function ActivityKanban({
  activities, loading, onMove, labelFor,
}: {
  activities: Activity[];
  loading?: boolean;
  /**
   * Applies the status change. Resolves true when it landed, false when it
   * didn't (Spark's Outcome dialog opened instead, or the request failed)
   * — the card then springs back to the column it came from.
   */
  onMove: (activity: Activity, status: string) => Promise<boolean>;
  labelFor: (slug: string) => string;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const [byStatus, setByStatus] = useState<Record<string, Activity[]>>({});
  const [moving, setMoving] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, Activity[]> = {};
    ACTIVITY_KANBAN_COLUMNS.forEach((c) => (next[c.value] = []));
    activities.forEach((a) => next[activityColumn(a)].push(a));
    setByStatus(next);
  }, [activities]);

  const onDragEnd = async (e: DragEndEvent) => {
    const id = String(e.active.id);
    const to = e.over ? String(e.over.id) : null;
    if (!to) return;
    let from = '';
    Object.entries(byStatus).forEach(([col, list]) => {
      if (list.some((a) => a.id === id)) from = col;
    });
    if (!from || from === to) return;

    const activity = byStatus[from].find((a) => a.id === id);
    if (!activity) return;

    // Optimistic move, reverted below if the change didn't take.
    setByStatus((cur) => {
      const next = { ...cur };
      next[from] = next[from].filter((a) => a.id !== id);
      next[to] = [{ ...activity, status: to } as Activity, ...(next[to] || [])];
      return next;
    });
    const revert = () => setByStatus((cur) => {
      const next = { ...cur };
      next[to] = (next[to] || []).filter((a) => a.id !== id);
      next[from] = [activity, ...(next[from] || [])];
      return next;
    });

    setMoving(ACTIVITY_KANBAN_COLUMNS.find((c) => c.value === to)?.label || 'Updating');
    try {
      if (!(await onMove(activity, to))) revert();
    } catch {
      // onMove surfaces its own toast; the board's job is just to put the card back.
      revert();
    } finally {
      setMoving(null);
    }
  };

  if (loading && activities.length === 0) {
    return <div style={{ padding: 40, textAlign: 'center' }}><LogoSpinner size={40} label="Loading activities…" /></div>;
  }

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      {/* Hidden on desktop; globals.css shows it on phones / tablets where the board stacks vertically. */}
      <div className="kanban-touch-hint" style={{
        display: 'none',
        fontSize: 12.5, color: T.dim, padding: '8px 12px',
        background: T.raised, border: `1px solid ${T.border}`,
        borderRadius: T.radius.md, marginBottom: 8, textAlign: 'center',
      }}>
        <Hand size={14} strokeWidth={1.6} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        Long-press an activity to drag it. Scroll down to see all statuses.
      </div>
      <div style={{ position: 'relative' }}>
        <div className="kanban-board" data-testid="activity-kanban" style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 8, scrollSnapType: 'x proximity' }}>
          {ACTIVITY_KANBAN_COLUMNS.map((c) => (
            <StatusColumn key={c.value} column={c} activities={byStatus[c.value] || []} labelFor={labelFor} />
          ))}
        </div>
        {moving && <LogoSpinner overlay size={56} label={`Moving to ${moving}…`} />}
      </div>
    </DndContext>
  );
}
