'use client';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Plus, Search, Upload } from 'lucide-react';
import { crmContacts, crmSettings } from '../../../../lib/crmApi';
import type { Contact } from '../../../../types/crm';
import ContactsTable, { CONTACT_COLUMNS } from '../../../../components/crm/ContactsTable';
import { usePagination } from '../../../../components/shared/Pagination';
import ViewCustomizer, { LayoutModeToggle } from '../../../../components/crm/shared/ViewCustomizer';
import { useViewPrefs } from '../../../../lib/crmViewPrefs';
import { useCrmDateRange } from '../../../../stores/crmDateRangeStore';
import { Badge, Button, Input, T } from '../../../../components/ui';
import { isB2bClientActive } from '../../../../lib/b2bClient';
import ContactAccountModal from '../../../../components/crm/spark/ContactAccountModal';
import { useFieldHelpers } from '../../../../lib/crm/useFieldHelpers';
import { useConfirm } from '../../../../components/ConfirmProvider';
import { usePageTitle } from '../../../../lib/pageTitle';
import { CrmToolbarLeft, CrmToolbarRight } from '../../../../components/crm/layout/CrmPageToolbar';

export default function ContactsListPage() {
  const confirm = useConfirm();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [isB2C, setIsB2C] = useState(false);
  usePageTitle('Contacts', isB2C
    ? 'Consumer profiles with loyalty tiers and consent flags, linked to their leads and deals.'
    : 'People at the companies you sell to, with their role, company and owner.');
  // Server-side sort. Empty key = backend default order (created_at). A header
  // click sets a real crm_contacts column and refetches.
  const [sort, setSort] = useState<{ key: string; order: 'asc' | 'desc' }>({ key: '', order: 'asc' });
  const view = useViewPrefs('contacts');
  const { fields, loaded: fieldsLoaded } = useFieldHelpers('contact');
  const hiddenSet = useMemo(() => new Set(view.prefs.hidden), [view.prefs.hidden]);
  // Global CRM date range (header picker). City scope is handled by the
  // layout remount; the date range is applied here as created_at from/to.
  const range = useCrmDateRange((s) => ({ from: s.from, to: s.to }));
  // Spark & Ray: attach an existing contact to an account (or move it) from the list.
  const spark = isB2bClientActive();
  const [accountFor, setAccountFor] = useState<Contact | null>(null);

  const reload = async () => {
    setLoading(true);
    try {
      const base: Record<string, string> = {};
      if (range.from) base.from = range.from;
      if (range.to) base.to = range.to;
      if (sort.key) { base.sort = sort.key; base.order = sort.order; }
      // The contacts endpoint pages at 50 by default (max 200) and returns a bare
      // array with no total, so a single unpaged call silently capped the list at
      // the first 50 — the rest were never fetched, and the client-side search /
      // pagination below only ever saw those. Pull every page (200 at a time)
      // until a short page marks the end, then work over the full set.
      const PAGE = 200;
      const all: Contact[] = [];
      for (let page = 1; page <= 100; page++) { // hard stop at 20k contacts
        const r = await crmContacts.list({ ...base, limit: PAGE, page });
        const batch = (r.data || []) as Contact[];
        all.push(...batch);
        if (batch.length < PAGE) break;
      }
      setContacts(all);
    }
    catch (e: any) { toast.error(e.message || 'Failed to load'); } finally { setLoading(false); }
  };

  useEffect(() => { reload(); /* eslint-disable-next-line */ }, [range.from, range.to, sort.key, sort.order]);

  useEffect(() => {
    crmSettings.get().then((r) => {
      if (r.data?.business_type === 'b2c') setIsB2C(true);
    }).catch(() => {});
  }, []);

  // `full_name` is never set by the backend for a contact — every other render
  // site here (the table row, the delete-confirm label) falls back to
  // first_name + last_name, but the search only checked full_name, so it only
  // ever matched the account name: a contact's own name search silently found
  // nothing unless full_name happened to be populated.
  const filtered = contacts.filter((c) => {
    if (!q) return true;
    const haystack = [
      c.full_name, `${c.first_name || ''} ${c.last_name || ''}`.trim(),
      c.email, c.phone, c.mobile, c.title, c.account_name,
    ].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(q.toLowerCase());
  });
  const { pageItems: pagedContacts, bar } = usePagination(filtered);

  const actions = (
    <>
      <LayoutModeToggle mode={view.prefs.mode} onSetMode={view.setMode} />
      <ViewCustomizer
        entityLabel="Contacts"
        columns={(CONTACT_COLUMNS as unknown as { key: string; label: string; locked?: boolean }[])
          .filter((c) => !(fieldsLoaded && fields.isHidden(c.key)))
          .map((c) => (spark && c.key === 'account' ? { ...c, label: 'Company' } : c))}
        hidden={view.prefs.hidden}
        mode={view.prefs.mode}
        onToggle={view.toggleHidden}
        onReset={view.reset}
      />
      <Button href="/dashboard/crm/contacts/import" toolbar icon={<Upload size={16} strokeWidth={1.8} />}>Import</Button>
      <Button href="/dashboard/crm/contacts/new" variant="primary" toolbar icon={<Plus size={16} strokeWidth={2} />}>New contact</Button>
    </>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Title now lives in the TopBar breadcrumb (usePageTitle above); the
          count badge and actions portal into CrmLayout's scope-badge / city
          / date-range row so the page starts with the search bar, not a
          repeated heading row. */}
      <CrmToolbarLeft>
        {!loading && <Badge mono style={{ fontSize: 11.5 }}>{contacts.length.toLocaleString()} {contacts.length === 1 ? 'contact' : 'contacts'}</Badge>}
      </CrmToolbarLeft>
      <CrmToolbarRight>{actions}</CrmToolbarRight>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '0 1 320px', minWidth: 220 }}>
          <Search size={15} strokeWidth={1.8} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: T.mute, pointerEvents: 'none' }} />
          <Input
            placeholder="Search contacts..."
            aria-label="Search contacts"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ paddingLeft: 34 }}
          />
        </div>
        {q && filtered.length !== contacts.length && (
          <span style={{ fontSize: 12.5, color: T.dim }}>{filtered.length.toLocaleString()} of {contacts.length.toLocaleString()} match</span>
        )}
      </div>

      <ContactsTable
        contacts={pagedContacts}
        loading={loading}
        isB2C={isB2C}
        hiddenColumns={hiddenSet}
        viewMode={view.prefs.mode === 'cards' ? 'cards' : 'table'}
        sort={sort}
        onSort={(key) => setSort((s) => s.key === key ? { key, order: s.order === 'asc' ? 'desc' : 'asc' } : { key, order: 'asc' })}
        onChangeAccount={spark ? setAccountFor : undefined}
        onDelete={async (c) => {
          const label = c.full_name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || c.email || 'this contact';
          if (!(await confirm({
            title: 'Delete this contact?',
            message: 'This removes the contact from your CRM',
            itemName: label,
            confirmLabel: 'Delete contact',
            confirmingLabel: 'Deleting…',
            tone: 'danger',
          }))) return;
          try {
            await crmContacts.remove(c.id);
            toast.success('Contact deleted');
            reload();
          } catch (e: unknown) {
            toast.error((e as { message?: string })?.message || 'Could not delete the contact');
          }
        }}
        onAssign={async (contactId, userId) => {
          await crmContacts.update(contactId, { owner_id: userId } as any);
          toast.success(userId ? 'Contact reassigned' : 'Contact unassigned');
          reload();
        }}
      />
      {bar}
      {spark && accountFor && (
        <ContactAccountModal contact={accountFor} open onClose={() => setAccountFor(null)} onSaved={() => reload()} />
      )}
    </div>
  );
}
