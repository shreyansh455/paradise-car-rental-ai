/**
 * Spacious, authenticated document verification gallery & full-screen lightbox viewer.
 *
 * Security:
 * - Every image is fetched with the staff member's bearer token via `fileUrl()` (never a public URL).
 * - Original full-resolution bytes are displayed (`object-fit: contain`, zero cropping) and downloaded via `?download=1`.
 * - Object URLs are revoked cleanly on unmount.
 */
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Maximize2, RotateCcw, RotateCw, Upload, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { DocumentReviewBody, DocumentType, StaffBookingDocument } from '../../../../shared/api-types';
import { fileUrl, post } from '../api';
import { dateIst, errorText } from '../lib';
import { Button, Pill, TextArea, toast } from '../ui';

const LABELS: Record<DocumentType, string> = {
  DL_FRONT: 'Driving Licence · Front',
  DL_BACK: 'Driving Licence · Back',
  AADHAAR_FRONT: 'Aadhaar · Front',
  AADHAAR_BACK: 'Aadhaar · Back',
};

const ORDER: Record<DocumentType, number> = {
  DL_FRONT: 0,
  DL_BACK: 1,
  AADHAAR_FRONT: 2,
  AADHAAR_BACK: 3,
};

function statusMeta(doc: StaffBookingDocument): { label: string; tone: 'good' | 'warn' | 'bad'; reasonText: string | null } {
  const isReupload = doc.status === 'REJECTED' && Boolean(doc.rejectionReason?.startsWith('REUPLOAD_REQUIRED:'));
  const cleanReason = doc.rejectionReason ? doc.rejectionReason.replace(/^REUPLOAD_REQUIRED:\s*/, '') : null;
  if (doc.status === 'VERIFIED') return { label: 'Verified', tone: 'good', reasonText: null };
  if (isReupload) return { label: 'Re-upload needed', tone: 'warn', reasonText: cleanReason };
  if (doc.status === 'REJECTED') return { label: 'Rejected', tone: 'bad', reasonText: cleanReason };
  return { label: 'Pending review', tone: 'warn', reasonText: null };
}

/** Downloads the original encrypted document through the authenticated API endpoint. */
async function downloadOriginal(doc: StaffBookingDocument) {
  try {
    const url = await fileUrl(`${doc.filePath}?download=1`);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.type.toLowerCase()}-${doc.id.slice(0, 8)}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    toast(errorText(err), 'bad');
  }
}

function useAuthImage(filePath: string) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let url: string | null = null;
    setSrc(null);
    setFailed(false);
    fileUrl(filePath)
      .then((u) => {
        if (!active) {
          URL.revokeObjectURL(u);
          return;
        }
        url = u;
        setSrc(u);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [filePath]);
  return { src, failed };
}

function ReviewBar({
  doc,
  onReviewed,
  compact = false,
}: {
  doc: StaffBookingDocument;
  onReviewed: (d: StaffBookingDocument) => void;
  compact?: boolean;
}) {
  const [mode, setMode] = useState<'idle' | 'REJECT' | 'REUPLOAD'>('idle');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(action: DocumentReviewBody['action']) {
    if (action === 'REJECT' && reason.trim().length < 3) {
      toast('Enter a rejection reason (at least 3 characters).', 'bad');
      return;
    }
    setBusy(true);
    try {
      const updated = await post<StaffBookingDocument>(`/v1/staff/documents/${doc.id}/review`, {
        action,
        reason: reason.trim() || undefined,
      });
      toast(action === 'APPROVE' ? `${LABELS[doc.type]} approved` : action === 'REUPLOAD' ? 'Re-upload requested' : 'Document rejected');
      setMode('idle');
      setReason('');
      onReviewed(updated);
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row gap-xs wrap">
        <Button variant={doc.status === 'VERIFIED' ? 'ghost' : 'primary'} busy={busy && mode === 'idle'} onClick={() => void submit('APPROVE')}>
          <Check size={14} /> {doc.status === 'VERIFIED' ? 'Approved' : 'Approve'}
        </Button>
        <Button variant="ghost" onClick={() => setMode(mode === 'REUPLOAD' ? 'idle' : 'REUPLOAD')}>
          <Upload size={14} /> Re-upload
        </Button>
        <Button variant="danger" onClick={() => setMode(mode === 'REJECT' ? 'idle' : 'REJECT')}>
          <X size={14} /> Reject
        </Button>
      </div>
      {mode !== 'idle' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: compact ? 8 : 10, borderRadius: 10, background: 'rgba(0,0,0,0.28)', border: '1px solid var(--border, rgba(255,255,255,0.12))' }}>
          <TextArea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            rows={2}
            placeholder={mode === 'REJECT' ? 'Mandatory rejection reason (sent to customer)…' : 'Tell customer what to fix (e.g. blurry / glare)…'}
          />
          <div className="row gap-xs">
            <Button variant={mode === 'REJECT' ? 'danger' : 'primary'} busy={busy} onClick={() => void submit(mode)}>
              {mode === 'REJECT' ? 'Confirm rejection' : 'Request re-upload'}
            </Button>
            <Button variant="ghost" onClick={() => { setMode('idle'); setReason(''); }}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DocumentCard({
  doc,
  canReview,
  onOpen,
  onReviewed,
}: {
  doc: StaffBookingDocument;
  canReview: boolean;
  onOpen: () => void;
  onReviewed: (d: StaffBookingDocument) => void;
}) {
  const { src, failed } = useAuthImage(doc.filePath);
  const meta = statusMeta(doc);
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 12,
        borderRadius: 14,
        background: 'var(--surface-2, rgba(255,255,255,0.03))',
        border: `1px solid ${meta.tone === 'bad' ? 'rgba(239,68,68,0.55)' : meta.tone === 'good' ? 'rgba(34,197,94,0.35)' : 'var(--border, rgba(255,255,255,0.12))'}`,
      }}
    >
      <div className="row spread gap-xs wrap">
        <div className="strong small">{LABELS[doc.type]}</div>
        <Pill tone={meta.tone}>{meta.label}</Pill>
      </div>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open full-screen viewer for ${LABELS[doc.type]}`}
        style={{
          position: 'relative',
          width: '100%',
          minHeight: 220,
          maxHeight: 360,
          borderRadius: 10,
          background: '#09090b',
          border: '1px solid rgba(255,255,255,0.08)',
          overflow: 'hidden',
          cursor: 'zoom-in',
          padding: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {src ? (
          <img
            src={src}
            alt={LABELS[doc.type]}
            style={{ width: '100%', height: '100%', maxHeight: 356, objectFit: 'contain', display: 'block' }}
          />
        ) : failed ? (
          <span className="muted small">Could not load document image</span>
        ) : (
          <span className="muted small">Loading document…</span>
        )}
        <span
          style={{
            position: 'absolute',
            right: 8,
            bottom: 8,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 12,
            padding: '4px 8px',
            borderRadius: 999,
            background: 'rgba(0,0,0,0.7)',
            color: '#fff',
          }}
        >
          <Maximize2 size={12} /> Full screen
        </span>
      </button>
      {meta.reasonText ? (
        <div className="small" style={{ color: meta.tone === 'bad' ? '#fca5a5' : '#fcd34d' }}>
          {meta.reasonText}
        </div>
      ) : null}
      <div className="row spread gap-xs wrap">
        <span className="small muted">Uploaded {dateIst(doc.uploadedAt, true)}</span>
        <button type="button" className="chip" onClick={() => void downloadOriginal(doc)}>
          <Download size={13} /> Download
        </button>
      </div>
      {canReview ? <ReviewBar doc={doc} onReviewed={onReviewed} /> : null}
    </div>
  );
}

function DocumentLightbox({
  docs,
  index,
  canReview,
  onChangeIndex,
  onClose,
  onReviewed,
}: {
  docs: StaffBookingDocument[];
  index: number;
  canReview: boolean;
  onChangeIndex: (next: number) => void;
  onClose: () => void;
  onReviewed: (d: StaffBookingDocument) => void;
}) {
  const doc = docs[index]!;
  const { src, failed } = useAuthImage(doc.filePath);
  const meta = statusMeta(doc);
  const [zoom, setZoom] = useState(1);
  const [rot, setRot] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchStart = useRef<{ dist: number; zoom: number } | null>(null);
  const dragStart = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    setZoom(1);
    setRot(0);
    setPan({ x: 0, y: 0 });
    pointers.current.clear();
    pinchStart.current = null;
    dragStart.current = null;
  }, [doc.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && docs.length > 1) onChangeIndex((index + 1) % docs.length);
      else if (e.key === 'ArrowLeft' && docs.length > 1) onChangeIndex((index - 1 + docs.length) % docs.length);
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(5, +(z + 0.5).toFixed(2)));
      else if (e.key === '-') setZoom((z) => Math.max(0.5, +(z - 0.5).toFixed(2)));
      else if (e.key === '0') { setZoom(1); setPan({ x: 0, y: 0 }); setRot(0); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docs.length, index, onChangeIndex, onClose]);

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    setZoom((z) => {
      const next = Math.min(5, Math.max(0.5, +(z + delta).toFixed(2)));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const onPointerDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinchStart.current = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), zoom };
      dragStart.current = null;
    } else if (pointers.current.size === 1) {
      dragStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinchStart.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const scale = pinchStart.current.dist > 0 ? dist / pinchStart.current.dist : 1;
      setZoom(Math.min(5, Math.max(0.5, +(pinchStart.current.zoom * scale).toFixed(2))));
    } else if (pointers.current.size === 1 && dragStart.current && zoom > 1) {
      setPan({ x: dragStart.current.px + (e.clientX - dragStart.current.x), y: dragStart.current.py + (e.clientY - dragStart.current.y) });
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinchStart.current = null;
    if (pointers.current.size === 0) dragStart.current = null;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={LABELS[doc.type]}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 500,
        background: 'rgba(6,6,8,0.96)',
        display: 'flex',
        flexDirection: 'column',
        color: '#fff',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
        <div className="row gap-xs wrap">
          <strong>{LABELS[doc.type]}</strong>
          <Pill tone={meta.tone}>{meta.label}</Pill>
          <span className="small muted">{index + 1} / {docs.length}</span>
        </div>
        <div className="row gap-xs wrap">
          <Button variant="ghost" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.5).toFixed(2)))} aria-label="Zoom out"><ZoomOut size={16} /></Button>
          <span className="small num" style={{ minWidth: 44, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
          <Button variant="ghost" onClick={() => setZoom((z) => Math.min(5, +(z + 0.5).toFixed(2)))} aria-label="Zoom in"><ZoomIn size={16} /></Button>
          <Button variant="ghost" onClick={() => setRot((r) => (r - 90) % 360)} aria-label="Rotate left"><RotateCcw size={16} /></Button>
          <Button variant="ghost" onClick={() => setRot((r) => (r + 90) % 360)} aria-label="Rotate right"><RotateCw size={16} /></Button>
          <Button variant="ghost" onClick={() => { setZoom(1); setRot(0); setPan({ x: 0, y: 0 }); }}>Reset</Button>
          <Button variant="ghost" onClick={() => void downloadOriginal(doc)}><Download size={15} /> Original</Button>
          <Button variant="ghost" onClick={onClose} aria-label="Close viewer"><X size={18} /></Button>
        </div>
      </div>

      <div
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => {
          if (zoom > 1) { setZoom(1); setPan({ x: 0, y: 0 }); } else setZoom(2);
        }}
        style={{
          flex: 1,
          position: 'relative',
          overflow: 'hidden',
          touchAction: 'none',
          cursor: zoom > 1 ? 'grab' : 'zoom-in',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
        }}
      >
        {docs.length > 1 ? (
          <button
            type="button"
            aria-label="Previous document"
            onClick={(e) => { e.stopPropagation(); onChangeIndex((index - 1 + docs.length) % docs.length); }}
            style={{ position: 'absolute', left: 16, zIndex: 2, background: 'rgba(0,0,0,0.65)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 999, width: 42, height: 42, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
          >
            <ChevronLeft size={22} />
          </button>
        ) : null}
        {src ? (
          <img
            src={src}
            alt={LABELS[doc.type]}
            draggable={false}
            style={{
              maxWidth: '92vw',
              maxHeight: '72vh',
              objectFit: 'contain',
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rot}deg)`,
              transition: pointers.current.size ? 'none' : 'transform 120ms ease-out',
              userSelect: 'none',
            }}
          />
        ) : failed ? (
          <span className="muted">Failed to load original document.</span>
        ) : (
          <span className="muted">Loading full-resolution image…</span>
        )}
        {docs.length > 1 ? (
          <button
            type="button"
            aria-label="Next document"
            onClick={(e) => { e.stopPropagation(); onChangeIndex((index + 1) % docs.length); }}
            style={{ position: 'absolute', right: 16, zIndex: 2, background: 'rgba(0,0,0,0.65)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 999, width: 42, height: 42, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
          >
            <ChevronRight size={22} />
          </button>
        ) : null}
      </div>

      <div style={{ padding: '12px 16px', borderTop: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div className="small muted">
          {meta.reasonText ? `Note: ${meta.reasonText} · ` : ''}Scroll or pinch to zoom · Drag when zoomed · Double-click to toggle 2×
        </div>
        {canReview ? <ReviewBar doc={doc} onReviewed={onReviewed} compact /> : null}
      </div>
    </div>
  );
}

export function DocumentGallery({
  documents,
  canReview,
  onUpdated,
}: {
  documents: StaffBookingDocument[];
  canReview: boolean;
  onUpdated: (doc: StaffBookingDocument) => void;
}) {
  const [viewerIdx, setViewerIdx] = useState<number | null>(null);
  const sorted = [...documents].sort((a, b) => (ORDER[a.type] ?? 9) - (ORDER[b.type] ?? 9));
  const dlDocs = sorted.filter((d) => d.type === 'DL_FRONT' || d.type === 'DL_BACK');
  const idDocs = sorted.filter((d) => d.type !== 'DL_FRONT' && d.type !== 'DL_BACK');

  if (!sorted.length) {
    return (
      <div className="subcard">
        <div className="eyebrow">Customer Documents</div>
        <p className="small muted">No documents uploaded for this booking yet.</p>
      </div>
    );
  }

  const openDoc = (id: string) => {
    const idx = sorted.findIndex((d) => d.id === id);
    if (idx >= 0) setViewerIdx(idx);
  };

  return (
    <div className="subcard" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="row spread gap-xs wrap">
        <div>
          <div className="eyebrow">Customer Documents</div>
          <div className="small muted">Protected full-resolution viewer — click any card to zoom, rotate or verify</div>
        </div>
        <Pill tone={sorted.every((d) => d.status === 'VERIFIED') ? 'good' : sorted.some((d) => d.status === 'REJECTED') ? 'bad' : 'warn'}>
          {sorted.filter((d) => d.status === 'VERIFIED').length} / {sorted.length} verified
        </Pill>
      </div>

      {dlDocs.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="small strong">Driving Licence (Front &amp; Back)</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
            {dlDocs.map((d) => (
              <DocumentCard key={d.id} doc={d} canReview={canReview} onOpen={() => openDoc(d.id)} onReviewed={onUpdated} />
            ))}
          </div>
        </div>
      ) : null}

      {idDocs.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="small strong">Identity Documents (Aadhaar)</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
            {idDocs.map((d) => (
              <DocumentCard key={d.id} doc={d} canReview={canReview} onOpen={() => openDoc(d.id)} onReviewed={onUpdated} />
            ))}
          </div>
        </div>
      ) : null}

      {viewerIdx !== null ? (
        <DocumentLightbox
          docs={sorted}
          index={viewerIdx}
          canReview={canReview}
          onChangeIndex={setViewerIdx}
          onClose={() => setViewerIdx(null)}
          onReviewed={onUpdated}
        />
      ) : null}
    </div>
  );
}
