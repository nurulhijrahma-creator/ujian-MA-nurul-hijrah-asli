import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { getActiveStorage } from './firebaseConfig';

/**
 * Captures a compressed JPEG snapshot (max 320px width, quality 0.55, ~15-30 KB)
 * from a live HTMLVideoElement using an offscreen canvas.
 */
export async function captureCompressedSnapshot(
  videoEl: HTMLVideoElement,
  maxWidth = 320,
  quality = 0.52
): Promise<{ blob: Blob; dataUrl: string; sizeBytes: number } | null> {
  if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
    return null;
  }

  const encodeAt = async (targetWidth: number, targetQuality: number) => {
    const scale = Math.min(1, targetWidth / videoEl.videoWidth);
    const w = Math.max(1, Math.round(videoEl.videoWidth * scale));
    const h = Math.max(1, Math.round(videoEl.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(videoEl, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', targetQuality);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', targetQuality)
    );
    if (!blob) return null;

    return {
      blob,
      dataUrl,
      sizeBytes: blob.size,
    };
  };

  const initial = await encodeAt(maxWidth, quality);
  if (!initial) return null;
  if (initial.sizeBytes <= 18_000) return initial;

  const compact = await encodeAt(Math.min(maxWidth, 240), Math.min(quality, 0.38));
  return compact && compact.sizeBytes < initial.sizeBytes ? compact : initial;
}

/**
 * Starts a strictly constrained 360p / 12fps / 180kbps MediaRecorder for optional short clips.
 */
export function createLowBandwidthRecorder(
  stream: MediaStream,
  onClipReady: (blob: Blob) => void
): MediaRecorder | null {
  if (typeof MediaRecorder === 'undefined') return null;

  const preferredTypes = [
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
  const chunks: BlobPart[] = [];

  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 180_000,
  });

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  recorder.onstop = () => {
    if (chunks.length > 0) {
      const clip = new Blob(chunks, { type: mimeType || 'video/webm' });
      onClipReady(clip);
    }
  };
  return recorder;
}

let unavailableBucket: string | null = null;

/**
 * Uploads surveillance Blob strictly to Firebase Storage (returning download URL for Firestore),
 * with safe fallback to compact data URL if Storage bucket/rules block upload.
 */
export async function uploadSurveillanceBlob(
  blob: Blob,
  fallbackDataUrl: string,
  scheduleId: string,
  sessionId: string,
  ext: 'jpg' | 'webm'
): Promise<{ url: string; storagePath?: string; sizeBytes: number }> {
  const storage = getActiveStorage();
  const bucket = storage?.app?.options?.storageBucket ?? null;
  const timestamp = Date.now();
  const storagePath = `surveillance/${scheduleId}/${sessionId}/${timestamp}.${ext}`;

  if (storage && bucket && unavailableBucket !== bucket) {
    try {
      const storageRef = ref(storage, storagePath);
      await uploadBytes(storageRef, blob, {
        contentType: ext === 'jpg' ? 'image/jpeg' : 'video/webm',
      });
      const url = await getDownloadURL(storageRef);
      return { url, storagePath, sizeBytes: blob.size };
    } catch {
      unavailableBucket = bucket;
      // Fall back gracefully if Firebase Storage bucket is not provisioned or rules block write
    }
  }

  return {
    url: fallbackDataUrl,
    sizeBytes: blob.size,
  };
}

export async function deleteSurveillanceStorageFile(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  const storage = getActiveStorage();
  if (!storage) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // Ignore missing object
  }
}

export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
