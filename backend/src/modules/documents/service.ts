import { one, query, type Db } from '../../db/pool.ts';
import { badRequest, conflict } from '../../lib/errors.ts';
import { sha256Hex } from '../../lib/security.ts';
import { putDocument, removeDocument } from '../../integrations/storage.ts';
import type { DocumentType, UserDocument } from '../../../../shared/api-types.ts';

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

/** Detects the real file type from its first bytes; the client's declared type is not trusted. */
export function sniffImage(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

export interface DocumentRow {
  id: string;
  user_id: string;
  type: DocumentType;
  storage_key: string;
  mime_type: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'SUPERSEDED' | 'DELETED';
  rejection_reason: string | null;
  created_at: Date;
  reviewed_at: Date | null;
}

export function toDocument(r: DocumentRow): UserDocument {
  return {
    id: r.id,
    type: r.type,
    status: r.status === 'VERIFIED' ? 'VERIFIED' : r.status === 'REJECTED' ? 'REJECTED' : 'PENDING',
    rejectionReason: r.rejection_reason,
    uploadedAt: r.created_at.toISOString(),
    reviewedAt: r.reviewed_at?.toISOString() ?? null,
  };
}

/** Latest document of each type for a customer (live ones, or the latest rejection so they know to re-upload). */
export async function currentDocuments(db: Db, userId: string): Promise<DocumentRow[]> {
  return query<DocumentRow>(
    db,
    `SELECT DISTINCT ON (type) * FROM documents
      WHERE user_id = $1 AND status IN ('PENDING', 'VERIFIED', 'REJECTED')
      ORDER BY type, (status IN ('PENDING','VERIFIED')) DESC, created_at DESC`,
    [userId],
  );
}

/** Batch variant of currentDocuments for multiple customers in one query (eliminates N+1 in admin booking lists). */
export async function currentDocumentsForUsers(db: Db, userIds: string[]): Promise<Map<string, DocumentRow[]>> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  const map = new Map<string, DocumentRow[]>();
  if (!uniqueIds.length) return map;
  const rows = await query<DocumentRow>(
    db,
    `SELECT DISTINCT ON (user_id, type) * FROM documents
      WHERE user_id = ANY($1) AND status IN ('PENDING', 'VERIFIED', 'REJECTED')
      ORDER BY user_id, type, (status IN ('PENDING','VERIFIED')) DESC, created_at DESC`,
    [uniqueIds],
  );
  for (const r of rows) {
    let list = map.get(r.user_id);
    if (!list) {
      list = [];
      map.set(r.user_id, list);
    }
    list.push(r);
  }
  return map;
}

/** Encrypts and stores a new document, superseding the previous one of the same type. */
/** `byStaff`: counter staff, who check the originals in person, may replace a verified document at any time. */
export async function storeDocument(db: Db, userId: string, type: DocumentType, bytes: Buffer, opts: { byStaff?: boolean } = {}): Promise<DocumentRow> {
  if (bytes.length > MAX_DOCUMENT_BYTES) throw badRequest('FILE_TOO_LARGE', 'The photo is larger than 5 MB.');
  const mime = sniffImage(bytes);
  if (!mime) throw badRequest('UNSUPPORTED_FILE', 'Upload a JPEG, PNG or WebP photo.');

  const key = await putDocument(bytes);
  try {
    const previous = await one<{ id: string; storage_key: string; status: string }>(db, `SELECT id, storage_key, status FROM documents WHERE user_id = $1 AND type = $2 AND status IN ('PENDING','VERIFIED') FOR UPDATE`, [userId, type]);
    // A verified document is what staff checked for an approved, paid or running booking: it cannot be swapped then.
    if (previous?.status === 'VERIFIED' && !opts.byStaff) {
      const live = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings WHERE user_id = $1 AND status IN ('APPROVED', 'CONFIRMED', 'ON_RENT')`, [userId]);
      if ((live?.n ?? 0) > 0) throw conflict('DOCUMENT_IN_USE', 'This verified document is in use for a current booking. You can replace it after the trip.');
    }
    if (previous) await db.query(`UPDATE documents SET status = 'SUPERSEDED' WHERE id = $1`, [previous.id]);
    const row = await one<DocumentRow>(
      db,
      `INSERT INTO documents (user_id, type, storage_key, mime_type, size_bytes, sha256) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [userId, type, key, mime, bytes.length, sha256Hex(bytes)],
    );
    return row!;
  } catch (err) {
    await removeDocument(key);
    throw err;
  }
}

/** Throws unless the customer has every required document uploaded and not rejected. */
export async function assertDocumentsReady(db: Db, userId: string, required: DocumentType[]): Promise<void> {
  const docs = await query<{ type: DocumentType }>(db, `SELECT type FROM documents WHERE user_id = $1 AND status IN ('PENDING','VERIFIED')`, [userId]);
  const have = new Set(docs.map((d) => d.type));
  const missing = required.filter((t) => !have.has(t));
  if (missing.length) {
    const names: Record<DocumentType, string> = { DL_FRONT: 'driving licence (front)', DL_BACK: 'driving licence (back)', AADHAAR_FRONT: 'Aadhaar (front)', AADHAAR_BACK: 'Aadhaar (back)' };
    throw badRequest('DOCUMENTS_MISSING', `Upload your ${missing.map((m) => names[m]).join(', ')} before booking.`);
  }
}
