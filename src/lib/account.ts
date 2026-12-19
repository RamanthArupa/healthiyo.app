import { api } from './supabase';

export async function deleteAccountApi(): Promise<void> {
  const res = await api('/api/account', { method: 'DELETE' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Delete failed (${res.status})`);
  }
}

/** Downloads one JSON file of this account's data. */
export async function downloadExport(): Promise<void> {
  const res = await api('/api/account/export');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const date = new Date().toISOString().slice(0, 10);
  triggerDownload(blob, `healthiyo-export-${date}.json`);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** One-time download URL for the PDF (valid 60 s, tied to this user). */
export async function createExportLink(): Promise<string> {
  const res = await api('/api/account/export-link', { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Couldn't build your PDF. Try again or download the JSON file.");
  return body.url as string;
}

/**
 * Starts the PDF download through Android's download manager (window.location.href
 * to the one-time link), which works in the installed PWA where blob downloads don't.
 * Returns a File when the browser can share files, so the sheet can offer "Share PDF".
 */
export async function downloadExportPdf(): Promise<File | null> {
  const filename = `healthiyo-data-${new Date().toISOString().slice(0, 10)}.pdf`;
  let file: File | null = null;
  if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
    const first = await createExportLink();
    const res = await fetch(first);
    if (!res.ok) throw new Error("Couldn't build your PDF. Try again or download the JSON file.");
    const blob = await res.blob();
    const candidate = new File([blob], filename, { type: 'application/pdf' });
    if (navigator.canShare({ files: [candidate] })) file = candidate;
  }
  const url = await createExportLink();
  window.location.href = url;
  return file;
}

/** Native share of the PDF where the browser supports sharing files. */
export async function sharePdfFile(file: File): Promise<void> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
  await navigator.share({ files: [file], title: file.name });
}
