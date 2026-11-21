import { createHash } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { pool } from '../lib/db';
import { UUID_RE, sniffImageMime } from '../lib/quizImages';

// ── Admin: upload one image ──────────────────────────────────────
// The image arrives as the RAW request body (see quizImage.routes.ts),
// not inside JSON — base64-in-JSON would hit the server's 100 KB JSON
// limit and inflate every diagram by a third. One image per request.
//
// Identical bytes are stored once: a second upload of the same diagram
// returns the existing row's id (and refreshes last_used_at so orphan
// cleanup leaves it alone).
export async function uploadImage(req: Request, res: Response, next: NextFunction) {
  try {
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Send the image as the raw request body with an image/png, image/jpeg or image/webp Content-Type.',
      });
    }

    // Trust the bytes, not the header.
    const mime = sniffImageMime(body);
    if (!mime) {
      return res.status(415).json({ success: false, message: 'That file is not a valid PNG, JPEG or WebP image.' });
    }

    const hash = createHash('sha256').update(body).digest('hex');
    // DO UPDATE (rather than DO NOTHING) purely so RETURNING hands back the
    // existing row's id on a duplicate upload.
    const result = await pool.query(
      `INSERT INTO quiz_images (content_hash, mime_type, byte_size, data)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (content_hash) DO UPDATE SET last_used_at = now()
       RETURNING id`,
      [hash, mime, body.length, body]
    );

    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    next(err);
  }
}

// ── Public: serve an image ───────────────────────────────────────
// Deliberately public. Browsers load <img> tags without sending cookies,
// and the id is an unguessable UUID that's only ever handed to a quiz
// taker along with the question it belongs to.
export async function serveImage(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(404).json({ success: false, message: 'Image not found' });

    const result = await pool.query(
      `SELECT mime_type, content_hash, data FROM quiz_images WHERE id = $1`,
      [id]
    );
    const image = result.rows[0];
    if (!image) return res.status(404).json({ success: false, message: 'Image not found' });

    const etag = `"${image.content_hash}"`;
    res.set({
      'Content-Type': image.mime_type,
      // An id's bytes never change (the hash is fixed), so it's safe to
      // cache for a year and tell the browser not to even revalidate.
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: etag,
      // helmet() defaults this to same-origin, which makes browsers refuse
      // to show the image on a page from a different origin — and the site
      // (Vercel) and API (Render) ARE different origins. This route is the
      // one place that has to opt out.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });

    if (req.headers['if-none-match'] === etag) return res.status(304).end();

    res.set('Content-Length', String(image.data.length));
    res.end(image.data);
  } catch (err) {
    next(err);
  }
}
