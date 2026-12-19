// Bottom sheet for photo choices: take a photo (camera) or choose from gallery.
// Used by the barcode photo button in Scan.tsx and by each slot in LabelScan.tsx.

import { useRef } from 'react';
import { useBackLayer, useSwipeDown } from '../lib/useBackLayer';

interface Props {
  open: boolean;
  onClose: () => void;
  onFile: (file: File) => void;
}

export default function PhotoPickerSheet({ open, onClose, onFile }: Props) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const close = useBackLayer({ id: 'photo-picker', kind: 'sheet', active: open, onClose });
  const swipe = useSwipeDown(close);

  if (!open) return null;

  const handle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onFile(file);
    close();
  };

  return (
    <div className="install-backdrop" role="dialog" aria-modal="true" aria-label="Add a photo" onClick={close}>
      <section className="install-sheet photo-sheet" onClick={(e) => e.stopPropagation()} {...swipe}>
        <div className="install-grabber" aria-hidden="true" />
        <h2>Add a photo</h2>
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={handle} />
        <input ref={galleryRef} type="file" accept="image/*" hidden onChange={handle} />
        <button type="button" className="photo-choice" onClick={() => cameraRef.current?.click()}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
          Take a photo
        </button>
        <button type="button" className="photo-choice" onClick={() => galleryRef.current?.click()}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3 16l5-5 4 4 3-3 6 6" />
          </svg>
          Choose from gallery
        </button>
        <button type="button" className="ghost-btn" onClick={close}>
          Cancel
        </button>
      </section>
    </div>
  );
}
