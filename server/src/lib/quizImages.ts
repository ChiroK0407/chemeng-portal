import { pool } from './db';

// Hard server-side cap. The browser compresses diagrams to well under
// this before uploading (see src/utils/toDiagramBlob.ts); this is the
// backstop for anything that bypasses the admin UI.
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

// How long an unreferenced image survives before cleanup may delete it.
// An image is uploaded the moment you pick it, but only becomes
// "referenced" when you save the quiz — this window is what lets you take
// your time in the editor without the image being swept away.
export const ORPHAN_GRACE_MINUTES = 60;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

// Decide the format from the file's actual first bytes rather than
// trusting the Content-Type header the client claims. Returns null for
// anything that isn't a real PNG, JPEG or WebP.
export function sniffImageMime(buf: Buffer): ImageMime | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return 'image/png';

  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';

  // WebP is a RIFF container: "RIFF" <size> "WEBP"
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) return 'image/webp';

  return null;
}

// Deletes images that no question or option references and that haven't
// been touched within the grace window. Best-effort housekeeping: it
// keeps deleted/edited quizzes from slowly eating the database's storage
// allowance. Returns how many rows it removed.
export async function pruneOrphanImages(): Promise<number> {
  const result = await pool.query(
    `DELETE FROM quiz_images i
     WHERE i.last_used_at < now() - make_interval(mins => $1::int)
       AND NOT EXISTS (SELECT 1 FROM quiz_questions q WHERE q.image_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM quiz_options   o WHERE o.image_id = i.id)`,
    [ORPHAN_GRACE_MINUTES]
  );
  return result.rowCount ?? 0;
}
