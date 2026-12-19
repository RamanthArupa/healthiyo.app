// Camera choice for the live scanner: pick the main back camera, not an
// ultra-wide / macro / tele lens, unless that is all there is.

export interface CameraInfo {
  deviceId: string;
  label: string;
}

const BACK = /back|rear|environment/i;
const AVOID = /ultra|0\.5|macro|depth|tele/i;
const WIDE = /wide/i;

/**
 * Picks the camera to open: the remembered device when it still exists,
 * otherwise the best back camera (labels without ultra/0.5/macro/depth/tele,
 * and without "wide" unless that is the only option), otherwise the first one.
 */
export function pickCamera(devices: CameraInfo[], preferredDeviceId?: string | null): string | null {
  const cams = devices.filter((d) => d.deviceId);
  if (cams.length === 0) return null;
  if (preferredDeviceId && cams.some((c) => c.deviceId === preferredDeviceId)) return preferredDeviceId;

  const backs = cams.filter((c) => BACK.test(c.label));
  const pool = backs.length > 0 ? backs : cams;

  const plain = pool.filter((c) => !AVOID.test(c.label) && !WIDE.test(c.label));
  if (plain.length > 0) return plain[0].deviceId;

  // "wide" is fine when nothing else is left (e.g. "Back Wide Camera" alone).
  const notAvoid = pool.filter((c) => !AVOID.test(c.label));
  if (notAvoid.length > 0) return notAvoid[0].deviceId;

  return pool[0].deviceId;
}

/** Next camera in the list, wrapping around. */
export function nextCamera(devices: CameraInfo[], current: string | null): string | null {
  const cams = devices.filter((d) => d.deviceId);
  if (cams.length === 0) return null;
  const idx = cams.findIndex((c) => c.deviceId === current);
  return cams[(idx + 1) % cams.length].deviceId;
}
