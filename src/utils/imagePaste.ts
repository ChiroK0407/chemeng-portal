// The first image on a paste event's clipboard, or null if it carries
// none. This is what makes "screenshot a figure from the PDF, then Ctrl+V
// it into the editor" work. Callers only call preventDefault() when this
// returns a file, so pasting ordinary text into the same field behaves
// exactly as normal.
export function pastedImageFile(e: { clipboardData: DataTransfer | null }): File | null {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (const item of Array.from(items)) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      return item.getAsFile();
    }
  }
  return null;
}
