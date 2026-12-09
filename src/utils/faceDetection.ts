export const MAX_FACE_VIOLATION_TOLERANCE = 50;
export const FACE_MISSING_STREAK_THRESHOLD = 2;

export type FaceCheckStatus = 'idle' | 'detected' | 'missing' | 'camera_off';

export interface FaceFrameAnalysis {
  faceDetected: boolean;
  reason: string;
  meanLuma: number;
  lumaStdDev: number;
  skinRatio: number;
  centerEdgeRatio: number;
}

export interface FaceStreakEvaluation {
  nextConsecutiveMissing: number;
  shouldRecordViolation: boolean;
  nextFaceViolations: number;
  remainingTolerance: number;
  shouldAutoSubmit: boolean;
}

/**
 * Checks whether an RGB pixel matches human skin tone in YCbCr color space.
 * Covers broad light-to-deep skin complexions under varying indoor lighting.
 */
export function isSkinToneRgb(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 28 || y > 246) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 74 && cb <= 134 && cr >= 129 && cr <= 180;
}

/**
 * Pure heuristic analyzer over a downscaled RGBA frame buffer (e.g. 64x48).
 * Detects whether a human face/head with eyes/mouth contrast and natural illumination
 * is present in the frame, while rejecting dark/covered lenses, blank walls, or empty frames.
 */
export function analyzeFaceFramePixels(
  rgba: ArrayLike<number>,
  width: number,
  height: number
): FaceFrameAnalysis {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) {
    return {
      faceDetected: false,
      reason: 'Frame kamera tidak valid',
      meanLuma: 0,
      lumaStdDev: 0,
      skinRatio: 0,
      centerEdgeRatio: 0,
    };
  }

  const totalPixels = width * height;
  const lumaGrid = new Float32Array(totalPixels);
  let lumaSum = 0;

  for (let i = 0; i < totalPixels; i += 1) {
    const idx = i * 4;
    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    lumaGrid[i] = luma;
    lumaSum += luma;
  }

  const meanLuma = lumaSum / totalPixels;
  let varianceSum = 0;
  for (let i = 0; i < totalPixels; i += 1) {
    const diff = lumaGrid[i] - meanLuma;
    varianceSum += diff * diff;
  }
  const lumaStdDev = Math.sqrt(varianceSum / totalPixels);

  if (meanLuma < 16) {
    return {
      faceDetected: false,
      reason: 'Kamera terlalu gelap atau tertutup',
      meanLuma,
      lumaStdDev,
      skinRatio: 0,
      centerEdgeRatio: 0,
    };
  }

  if (lumaStdDev < 8) {
    return {
      faceDetected: false,
      reason: 'Lensa mengarah ke bidang kosong / tidak ada wajah',
      meanLuma,
      lumaStdDev,
      skinRatio: 0,
      centerEdgeRatio: 0,
    };
  }

  // Analyze central portrait window where student's face should appear
  const xStart = Math.floor(width * 0.18);
  const xEnd = Math.ceil(width * 0.82);
  const yStart = Math.floor(height * 0.1);
  const yEnd = Math.ceil(height * 0.88);

  let centerPixels = 0;
  let skinPixels = 0;
  let edgePixels = 0;

  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      const pIdx = y * width + x;
      const idx = pIdx * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;

      centerPixels += 1;
      if (isSkinToneRgb(r, g, b)) {
        skinPixels += 1;
      }

      if (x + 1 < xEnd && y + 1 < yEnd) {
        const curLuma = lumaGrid[pIdx];
        const dx = Math.abs(curLuma - lumaGrid[pIdx + 1]);
        const dy = Math.abs(curLuma - lumaGrid[pIdx + width]);
        if (dx + dy > 16) {
          edgePixels += 1;
        }
      }
    }
  }

  const safeCenter = Math.max(1, centerPixels);
  const skinRatio = skinPixels / safeCenter;
  const centerEdgeRatio = edgePixels / safeCenter;

  // A visible face has meaningful skin-tone presence AND facial contrast (eyes/brows/mouth)
  const hasSkin = skinRatio >= 0.08;
  const hasDetail = centerEdgeRatio >= 0.03;

  if (!hasSkin) {
    return {
      faceDetected: false,
      reason: 'Wajah tidak terlihat di depan kamera',
      meanLuma,
      lumaStdDev,
      skinRatio,
      centerEdgeRatio,
    };
  }

  if (!hasDetail) {
    return {
      faceDetected: false,
      reason: 'Wajah tidak jelas atau kamera tertutup objek polos',
      meanLuma,
      lumaStdDev,
      skinRatio,
      centerEdgeRatio,
    };
  }

  return {
    faceDetected: true,
    reason: 'Wajah terlihat di layar',
    meanLuma,
    lumaStdDev,
    skinRatio,
    centerEdgeRatio,
  };
}

export function shouldAutoSubmitForFaceViolation(
  faceViolations: number,
  maxTolerance = MAX_FACE_VIOLATION_TOLERANCE
): boolean {
  return faceViolations > maxTolerance;
}

/**
 * Evaluates consecutive missing-face checks with tolerance up to 50 warnings.
 * Violations 1..50 trigger an on-screen warning and sound alert; violation 51 (> 50)
 * exceeds tolerance and triggers auto-submit.
 */
export function evaluateFaceMissingStreak(params: {
  faceDetected: boolean;
  consecutiveMissingChecks: number;
  currentFaceViolations: number;
  maxTolerance?: number;
  missingThreshold?: number;
}): FaceStreakEvaluation {
  const maxTolerance = params.maxTolerance ?? MAX_FACE_VIOLATION_TOLERANCE;
  const missingThreshold = params.missingThreshold ?? FACE_MISSING_STREAK_THRESHOLD;

  if (params.faceDetected) {
    return {
      nextConsecutiveMissing: 0,
      shouldRecordViolation: false,
      nextFaceViolations: params.currentFaceViolations,
      remainingTolerance: Math.max(0, maxTolerance - params.currentFaceViolations),
      shouldAutoSubmit: shouldAutoSubmitForFaceViolation(
        params.currentFaceViolations,
        maxTolerance
      ),
    };
  }

  const nextStreak = params.consecutiveMissingChecks + 1;
  if (nextStreak < missingThreshold) {
    return {
      nextConsecutiveMissing: nextStreak,
      shouldRecordViolation: false,
      nextFaceViolations: params.currentFaceViolations,
      remainingTolerance: Math.max(0, maxTolerance - params.currentFaceViolations),
      shouldAutoSubmit: false,
    };
  }

  const nextViolations = params.currentFaceViolations + 1;
  return {
    // Reset streak back to 0 so each subsequent warning needs a full streak window
    nextConsecutiveMissing: 0,
    shouldRecordViolation: true,
    nextFaceViolations: nextViolations,
    remainingTolerance: Math.max(0, maxTolerance - nextViolations),
    shouldAutoSubmit: shouldAutoSubmitForFaceViolation(nextViolations, maxTolerance),
  };
}
