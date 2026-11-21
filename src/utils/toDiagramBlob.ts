// Prepares a picked/pasted image for upload: decodes it, scales it down to
// at most 1200 px on the long side (never up), and re-encodes it.
//
// PNG first, because diagrams are line art and text labels — lossless
// keeps thin lines and small letters crisp, where JPEG smears them. If the
// PNG is large (e.g. a photo of a diagram), WebP is tried instead; and if
// even that is too big the image is shrunk further and retried.
//
// Re-encoding through a canvas also strips EXIF data, so a phone photo
// can't leak its GPS location into a public quiz.
//
// The server independently enforces a 2 MB cap and checks the file bytes,
// so none of this is a security boundary — it's what keeps uploads small
// and fast, and storage cheap.

const MAX_DIMENSION = 1200;
const PNG_GOOD_ENOUGH_BYTES = 400 * 1024;   // small enough — keep the lossless PNG
const HARD_LIMIT_BYTES = 1500 * 1024;       // server cap is 2 MB; stay comfortably under
const MAX_INPUT_BYTES = 25 * 1024 * 1024;   // don't even try to decode something absurd
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

export async function toDiagramBlob(file: File): Promise<Blob> {
  if (!ACCEPTED.includes(file.type)) {
    throw new Error('Please choose a PNG, JPEG, WebP, GIF or BMP image.');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('That file is too large — please choose one under 25 MB.');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('That file couldn’t be read as an image.');
  }

  try {
    let scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    for (let pass = 0; pass < 4; pass++) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Your browser couldn’t process that image.');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, width, height);

      const png = await encode(canvas, 'image/png');
      if (png && png.size <= PNG_GOOD_ENOUGH_BYTES) return png;

      // Browsers that can't encode WebP silently hand back a PNG instead,
      // so check the type we actually got.
      const webp = await encode(canvas, 'image/webp', 0.92);
      const best = [png, webp]
        .filter((b): b is Blob => !!b && (b.type === 'image/png' || b.type === 'image/webp'))
        .sort((a, b) => a.size - b.size)[0];
      if (best && best.size <= HARD_LIMIT_BYTES) return best;

      scale *= 0.75;
    }
    throw new Error('That image is too detailed to shrink enough — try cropping it to just the diagram.');
  } finally {
    bitmap.close();
  }
}
