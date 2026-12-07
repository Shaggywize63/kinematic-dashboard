'use client';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { SiGoogledrive } from 'react-icons/si';
import { ExternalLink, Trash2 } from 'lucide-react';
import api from '../../../lib/api';
import { useConfirm } from '../../ConfirmProvider';

export type DriveEntityType = 'lead' | 'contact' | 'deal' | 'account';

interface DriveAttachment {
  id: string;
  drive_file_id: string;
  name: string;
  mime_type: string | null;
  icon_url: string | null;
  web_view_link: string;
  thumbnail_link: string | null;
  created_at: string;
}

interface PickerToken { access_token: string; api_key: string }

declare global {
  interface Window {
    gapi?: { load: (lib: string, cb: () => void) => void };
    google?: { picker: Record<string, any> };
  }
}

let gapiScriptPromise: Promise<void> | null = null;
/** Loads Google's own Picker JS bundle once per page — not Kinematic's
 *  code, so there is nothing here to vendor or review; it runs Google's
 *  picker UI straight from google's own origin. */
function loadGapi(): Promise<void> {
  if (window.gapi) return Promise.resolve();
  if (gapiScriptPromise) return gapiScriptPromise;
  gapiScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Failed to load Google Picker'));
    document.head.appendChild(s);
  });
  return gapiScriptPromise;
}

function loadPicker(): Promise<void> {
  return loadGapi().then(() => new Promise<void>((resolve) => {
    window.gapi!.load('picker', () => resolve());
  }));
}

/**
 * "Attach from Drive" + the attached-files list, for a lead / contact /
 * deal / account detail page. The picker itself runs entirely in the
 * browser against Google's own origin — this component never asks the
 * backend to list or browse the user's Drive, only to mint a short-lived
 * access token (drive.file scope — see googleDrive.service.ts) and to
 * persist the file(s) the user actually picked.
 */
export default function DriveAttachments({ entityType, entityId }: { entityType: DriveEntityType; entityId: string }) {
  const confirm = useConfirm();
  const [files, setFiles] = useState<DriveAttachment[] | null>(null);
  const [opening, setOpening] = useState(false);

  const reload = useCallback(async () => {
    try {
      const r = await api.get<unknown>(`/api/v1/crm/drive-attachments?entity_type=${entityType}&entity_id=${entityId}`);
      // The backend's generic list route returns a raw array; guard against
      // an unexpected shape (e.g. a wrapped envelope) instead of crashing.
      setFiles(Array.isArray(r) ? r : Array.isArray((r as { data?: unknown })?.data) ? (r as { data: DriveAttachment[] }).data : []);
    } catch {
      setFiles([]);
    }
  }, [entityType, entityId]);

  useEffect(() => { reload(); }, [reload]);

  const attach = async () => {
    setOpening(true);
    try {
      const token = await api.get<PickerToken>('/api/v1/integrations/google-drive/picker-token');
      await loadPicker();
      const google = window.google!;
      const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
        .setIncludeFolders(true)
        .setSelectFolderEnabled(false);
      const picker = new google.picker.PickerBuilder()
        .addView(view)
        .setOAuthToken(token.access_token)
        .setDeveloperKey(token.api_key)
        .setCallback(async (data: any) => {
          if (data.action !== google.picker.Action.PICKED) return;
          const docs = data.docs || [];
          for (const doc of docs) {
            try {
              await api.post('/api/v1/crm/drive-attachments', {
                entity_type: entityType,
                entity_id: entityId,
                drive_file_id: doc.id,
                name: doc.name,
                mime_type: doc.mimeType || null,
                icon_url: doc.iconUrl || null,
                web_view_link: doc.url,
                thumbnail_link: doc.thumbnails?.[0]?.url || null,
              });
            } catch (e: any) {
              toast.error(e?.message || `Failed to attach ${doc.name}`);
            }
          }
          if (docs.length) { toast.success(docs.length === 1 ? 'File attached' : `${docs.length} files attached`); await reload(); }
        })
        .build();
      picker.setVisible(true);
    } catch (e: any) {
      if (e?.status === 409 || /connect google drive/i.test(e?.message || '')) {
        toast.error('Connect Google Drive first — Settings → Integrations → Productivity & SSO.');
      } else {
        toast.error(e?.message || 'Failed to open Google Drive picker');
      }
    } finally {
      setOpening(false);
    }
  };

  const remove = async (f: DriveAttachment) => {
    const ok = await confirm({
      title: 'Remove this file?',
      message: `"${f.name}" will no longer show here — the file itself is untouched in Google Drive.`,
      confirmLabel: 'Remove',
      confirmingLabel: 'Removing…',
      tone: 'default',
      irreversible: false,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/v1/crm/drive-attachments/${f.id}`);
      setFiles((prev) => (prev || []).filter((x) => x.id !== f.id));
    } catch (e: any) {
      toast.error(e?.message || 'Failed to remove');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <SiGoogledrive aria-hidden size={14} color="#4285F4" /> Drive files
        </div>
        <button onClick={attach} disabled={opening} style={{
          background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)',
          padding: '6px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer',
        }}>
          {opening ? 'Opening…' : 'Attach from Drive'}
        </button>
      </div>

      {files === null ? null : files.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>No files attached yet.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {files.map((f) => (
            <div key={f.id} style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px',
              borderRadius: 8, background: 'var(--s2)', fontSize: 12,
            }}>
              {f.icon_url
                ? <img src={f.icon_url} alt="" width={14} height={14} aria-hidden />
                : <SiGoogledrive aria-hidden size={14} color="#4285F4" />}
              <a href={f.web_view_link} target="_blank" rel="noreferrer" style={{
                flex: 1, minWidth: 0, color: 'var(--text)', textDecoration: 'none',
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}>{f.name}</a>
              <a href={f.web_view_link} target="_blank" rel="noreferrer" aria-label={`Open ${f.name}`} style={{ color: 'var(--text-dim)', display: 'inline-flex' }}>
                <ExternalLink size={13} aria-hidden />
              </a>
              <button onClick={() => remove(f)} aria-label={`Remove ${f.name}`} style={{
                background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', display: 'inline-flex',
              }}>
                <Trash2 size={13} aria-hidden />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
