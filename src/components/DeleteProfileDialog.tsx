// Confirm sheet for deleting a profile. Used by Profiles (⋯ menu) and the edit flow.

import { useState } from 'react';
import { deleteProfile, type ProfileRow } from '../lib/profiles';
import Sheet from './Sheet';

interface Props {
  profile: ProfileRow;
  onClose: () => void;
  onDeleted: (profileId: string, label: string) => void;
  onError?: (message: string) => void;
  /** Injected in tests. */
  deleter?: (id: string) => Promise<void>;
}

export default function DeleteProfileDialog({ profile, onClose, onDeleted, onError, deleter = deleteProfile }: Props) {
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await deleter(profile.id);
      onDeleted(profile.id, profile.label);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Could not delete that profile.');
      setBusy(false);
    }
  };

  return (
    <Sheet onClose={onClose} label={`Delete ${profile.label}`} className="settings-sheet">
      <h2>Delete {profile.label}?</h2>
      <p className="hint">Their scans and reactions are removed too. This can't be undone.</p>
      <button type="button" className="danger-btn" onClick={() => void confirm()} disabled={busy}>
        Delete
      </button>
      <button type="button" className="ghost-btn" onClick={onClose}>
        Cancel
      </button>
    </Sheet>
  );
}
