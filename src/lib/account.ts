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

/** Downloads the PDF report as healthiyo-data-YYYY-MM-DD.pdf and returns the File (for Share). */
export async function downloadExportPdf(): Promise<File> {
  const res = await api('/api/account/export.pdf');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `PDF export failed (${res.status})`);
  }
  const blob = await res.blob();
  const date = new Date().toISOString().slice(0, 10);
  const filename = `healthiyo-data-${date}.pdf`;
  triggerDownload(blob, filename);
  return new File([blob], filename, { type: 'application/pdf' });
}

/** Native share of the PDF where the browser supports sharing files. */
export async function sharePdfFile(file: File): Promise<void> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
  await navigator.share({ files: [file], title: file.name });
}
