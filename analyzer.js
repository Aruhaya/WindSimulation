/**
 * AeroSmoke Core Analysis Engine
 * Extracts wind-tunnel smoke streamlines from an image, detects or uses a user-defined
 * object silhouette, computes continuity-based velocity/pressure fields, wake width,
 * turbulence/vortex shedding, streamline curvature, and an overall Aerodynamicity Score.
 */

export const FLOW_DIRECTIONS = {
  LTR: 'ltr', // Left -> Right
  RTL: 'rtl', // Right -> Left
  TTB: 'ttb', // Top -> Bottom
  BTT: 'btt', // Bottom -> Top
};

/**
 * Normalize an ImageData buffer so that flow always runs Left -> Right (+x),
 * downsampled to maxDim for fast real-time analysis.
 */
export function prepareNormalizedBuffer(sourceCanvas, options) {
  const maxDim = options.maxDim || 680;
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const scaledW = Math.max(32, Math.round(srcW * scale));
  const scaledH = Math.max(32, Math.round(srcH * scale));

  const dir = options.flowDirection || FLOW_DIRECTIONS.LTR;
  const isVertical = dir === FLOW_DIRECTIONS.TTB || dir === FLOW_DIRECTIONS.BTT;
  const normW = isVertical ? scaledH : scaledW;
  const normH = isVertical ? scaledW : scaledH;

  const offscreen = document.createElement('canvas');
  offscreen.width = normW;
  offscreen.height = normH;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });

  ctx.save();
  if (dir === FLOW_DIRECTIONS.RTL) {
    ctx.translate(normW, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(sourceCanvas, 0, 0, scaledW, scaledH);
  } else if (dir === FLOW_DIRECTIONS.TTB) {
    // Top->Bottom becomes Left->Right: rotate -90 deg
    ctx.translate(0, normH);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(sourceCanvas, 0, 0, scaledW, scaledH);
  } else if (dir === FLOW_DIRECTIONS.BTT) {
    // Bottom->Top becomes Left->Right: rotate +90 deg
    ctx.translate(normW, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(sourceCanvas, 0, 0, scaledW, scaledH);
  } else {
    ctx.drawImage(sourceCanvas, 0, 0, scaledW, scaledH);
  }
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, normW, normH);
  return {
    imgData,
    normW,
    normH,
    srcW,
    srcH,
    scale,
    dir,
  };
}

/**
 * Transform normalized (x, y) back to original sourceCanvas coordinates.
 */
export function normToSource(nx, ny, prep) {
  const { normW, normH, scale, dir } = prep;
  let sx, sy;
  if (dir === FLOW_DIRECTIONS.RTL) {
    sx = normW - 1 - nx;
    sy = ny;
  } else if (dir === FLOW_DIRECTIONS.TTB) {
    sx = ny;
    sy = normW - 1 - nx;
  } else if (dir === FLOW_DIRECTIONS.BTT) {
    sx = normH - 1 - ny;
    sy = nx;
  } else {
    sx = nx;
    sy = ny;
  }
  return { x: sx / scale, y: sy / scale };
}

/**
 * Transform user-painted mask canvas (same dimensions as sourceCanvas) into normalized Uint8Array.
 */
export function normalizeUserMask(maskCanvas, prep) {
  if (!maskCanvas) return null;
  const { normW, normH, dir } = prep;
  const off = document.createElement('canvas');
  off.width = normW;
  off.height = normH;
  const ctx = off.getContext('2d', { willReadFrequently: true });

  const isVertical = dir === FLOW_DIRECTIONS.TTB || dir === FLOW_DIRECTIONS.BTT;
  const scaledW = isVertical ? normH : normW;
  const scaledH = isVertical ? normW : normH;

  ctx.save();
  if (dir === FLOW_DIRECTIONS.RTL) {
    ctx.translate(normW, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(maskCanvas, 0, 0, scaledW, scaledH);
  } else if (dir === FLOW_DIRECTIONS.TTB) {
    ctx.translate(0, normH);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(maskCanvas, 0, 0, scaledW, scaledH);
  } else if (dir === FLOW_DIRECTIONS.BTT) {
    ctx.translate(normW, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(maskCanvas, 0, 0, scaledW, scaledH);
  } else {
    ctx.drawImage(maskCanvas, 0, 0, scaledW, scaledH);
  }
  ctx.restore();

  const data = ctx.getImageData(0, 0, normW, normH).data;
  const mask = new Uint8Array(normW * normH);
  let count = 0;
  for (let i = 0; i < normW * normH; i++) {
    if (data[i * 4 + 3] > 40) {
      mask[i] = 1;
      count++;
    }
  }
  return count > 20 ? mask : null;
}

/**
 * Compute enhanced smoke intensity map S(x, y) in [0, 1].
 */
function computeSmokeField(imgData, normW, normH, options) {
  const { data } = imgData;
  const n = normW * normH;
  const lum = new Float32Array(n);
  const invert = options.polarity === 'dark';

  for (let i = 0; i < n; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (invert) l = 255 - l;
    lum[i] = l / 255;
  }

  // 3x3 Gaussian blur to suppress sensor noise
  const smooth = new Float32Array(n);
  for (let y = 1; y < normH - 1; y++) {
    const row = y * normW;
    for (let x = 1; x < normW - 1; x++) {
      const idx = row + x;
      smooth[idx] =
        (lum[idx - normW - 1] + 2 * lum[idx - normW] + lum[idx - normW + 1] +
         2 * lum[idx - 1] + 4 * lum[idx] + 2 * lum[idx + 1] +
         lum[idx + normW - 1] + 2 * lum[idx + normW] + lum[idx + normW + 1]) / 16;
    }
  }

  // Local vertical background estimation (wide 1D box window along y)
  // Helps isolate smoke filaments even with uneven wind tunnel lighting
  const win = Math.max(12, Math.round(normH * 0.08));
  const colPrefix = new Float32Array(normH + 1);
  const contrastBoost = options.contrast ?? 1.4;
  const smoke = new Float32Array(n);

  for (let x = 0; x < normW; x++) {
    colPrefix[0] = 0;
    for (let y = 0; y < normH; y++) {
      colPrefix[y + 1] = colPrefix[y] + smooth[y * normW + x];
    }
    for (let y = 0; y < normH; y++) {
      const y0 = Math.max(0, y - win);
      const y1 = Math.min(normH, y + win + 1);
      const localMean = (colPrefix[y1] - colPrefix[y0]) / (y1 - y0);
      const val = smooth[y * normW + x];
      // Blend raw intensity with local ridge prominence
      const ridge = Math.max(0, val - localMean * 0.72);
      const combined = Math.min(1, (0.55 * val + 0.85 * ridge) * contrastBoost);
      smoke[y * normW + x] = combined;
    }
  }

  return { lum: smooth, smoke };
}

/**
 * Auto-detect the solid object silhouette in the central test section if user
 * did not paint a custom mask.
 */
function autoDetectObjectMask(lum, smoke, normW, normH) {
  const mask = new Uint8Array(normW * normH);
  // Look for low-smoke, low-luminance (or solid uniform) region in central 10%..85% x, 8%..92% y
  const xMin = Math.floor(normW * 0.10);
  const xMax = Math.floor(normW * 0.85);
  const yMin = Math.floor(normH * 0.08);
  const yMax = Math.floor(normH * 0.92);

  // Estimate ambient smoke-free background luminance from corners
  let bgSum = 0;
  let bgCount = 0;
  for (let y = 2; y < Math.min(16, normH); y++) {
    for (let x = 2; x < Math.min(20, normW); x++) {
      bgSum += lum[y * normW + x];
      bgCount++;
    }
  }
  const bgLum = bgCount > 0 ? bgSum / bgCount : 0.1;

  // Candidate pixels: very low smoke signal AND not bright background
  const cand = new Uint8Array(normW * normH);
  for (let y = yMin; y < yMax; y++) {
    for (let x = xMin; x < xMax; x++) {
      const idx = y * normW + x;
      if (smoke[idx] < 0.16 && lum[idx] < Math.max(0.28, bgLum + 0.18)) {
        cand[idx] = 1;
      }
    }
  }

  // Find connected components via BFS, pick largest compact component in center
  const visited = new Uint8Array(normW * normH);
  let bestPixels = [];
  let bestScore = 0;
  const queue = new Int32Array(normW * normH);

  for (let y = yMin; y < yMax; y += 2) {
    for (let x = xMin; x < xMax; x += 2) {
      const start = y * normW + x;
      if (!cand[start] || visited[start]) continue;

      let head = 0, tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      const pixels = [];
      let minX = normW, maxX = 0, minY = normH, maxY = 0;

      while (head < tail) {
        const cur = queue[head++];
        pixels.push(cur);
        const cx = cur % normW;
        const cy = (cur / normW) | 0;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [cur - 1, cur + 1, cur - normW, cur + normW];
        for (let k = 0; k < 4; k++) {
          const nb = neighbors[k];
          if (nb >= 0 && nb < normW * normH && !visited[nb] && cand[nb]) {
            const nx = nb % normW;
            const ny = (nb / normW) | 0;
            if (nx >= xMin && nx <= xMax && ny >= yMin && ny <= yMax) {
              visited[nb] = 1;
              queue[tail++] = nb;
            }
          }
        }
      }

      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      // Reject huge background voids (> 55% of frame) or tiny specks
      if (pixels.length < 40 || (w > normW * 0.68 && h > normH * 0.68)) continue;
      // Prefer centrally located solid bodies
      const cxCenter = (minX + maxX) / 2;
      const cyCenter = (minY + maxY) / 2;
      const centerDist = Math.hypot((cxCenter - normW * 0.42) / normW, (cyCenter - normH * 0.5) / normH);
      const score = pixels.length * Math.exp(-2.5 * centerDist * centerDist);

      if (score > bestScore) {
        bestScore = score;
        bestPixels = pixels;
      }
    }
  }

  for (let i = 0; i < bestPixels.length; i++) {
    mask[bestPixels[i]] = 1;
  }
  return { mask, hasObject: bestPixels.length > 40 };
}

/**
 * Extract geometric bounds of the object mask.
 */
function extractObjectBounds(mask, normW, normH) {
  let xLead = normW, xTrail = 0, yTop = normH, yBot = 0;
  let area = 0;
  const colTop = new Int16Array(normW).fill(-1);
  const colBot = new Int16Array(normW).fill(-1);

  for (let x = 0; x < normW; x++) {
    for (let y = 0; y < normH; y++) {
      if (mask[y * normW + x]) {
        area++;
        if (x < xLead) xLead = x;
        if (x > xTrail) xTrail = x;
        if (y < yTop) yTop = y;
        if (y > yBot) yBot = y;
        if (colTop[x] === -1) colTop[x] = y;
        colBot[x] = y;
      }
    }
  }

  if (area < 30) {
    // Fallback virtual test zone if no object silhouette was detected
    return {
      detected: false,
      xLead: Math.round(normW * 0.28),
      xTrail: Math.round(normW * 0.62),
      yTop: Math.round(normH * 0.38),
      yBot: Math.round(normH * 0.62),
      chord: Math.round(normW * 0.34),
      height: Math.round(normH * 0.24),
      yCenter: Math.round(normH * 0.5),
      area: 0,
      colTop,
      colBot,
    };
  }

  return {
    detected: true,
    xLead,
    xTrail,
    yTop,
    yBot,
    chord: Math.max(10, xTrail - xLead + 1),
    height: Math.max(8, yBot - yTop + 1),
    yCenter: (yTop + yBot) / 2,
    area,
    colTop,
    colBot,
  };
}

/**
 * Detect smoke ridge peaks per column x, with subpixel y and filament width.
 */
function detectColumnRidges(smoke, mask, normW, normH, threshold) {
  const columns = new Array(normW);
  const minPeak = threshold;

  for (let x = 0; x < normW; x++) {
    const peaks = [];
    for (let y = 2; y < normH - 2; y++) {
      const idx = y * normW + x;
      if (mask[idx]) continue;
      const v = smoke[idx];
      if (v < minPeak) continue;
      const vPrev = smoke[(y - 1) * normW + x];
      const vNext = smoke[(y + 1) * normW + x];
      if (v >= vPrev && v > vNext) {
        // Subpixel parabolic interpolation
        const denom = vPrev - 2 * v + vNext;
        let ySub = y;
        if (Math.abs(denom) > 1e-5) {
          const offset = 0.5 * (vPrev - vNext) / denom;
          ySub = y + Math.max(-0.5, Math.min(0.5, offset));
        }

        // Measure filament half-max width (spread)
        const halfVal = v * 0.52;
        let wUp = 0, wDown = 0;
        while (y - wUp > 0 && wUp < 25 && smoke[(y - wUp) * normW + x] >= halfVal) wUp++;
        while (y + wDown < normH - 1 && wDown < 25 && smoke[(y + wDown) * normW + x] >= halfVal) wDown++;

        peaks.push({
          y: ySub,
          intensity: v,
          width: wUp + wDown,
          used: false,
        });
      }
    }
    columns[x] = peaks;
  }
  return columns;
}

/**
 * Track continuous streamlines from upstream to downstream.
 */
function trackStreamlines(columns, mask, normW, normH, objBounds, maxStreams) {
  const minSpacing = Math.max(4, Math.round(normH / (maxStreams * 1.4)));
  const tracks = [];
  const active = [];

  // Seed tracks in upstream zone (first 15% of width)
  const seedEnd = Math.min(normW - 1, Math.max(8, Math.floor(normW * 0.16)));
  const searchWindow = Math.max(6, Math.round(normH * 0.032));
  const maxGap = Math.max(6, Math.round(normW * 0.025));

  for (let x = 0; x < normW; x++) {
    const peaks = columns[x];

    // 1. Advance existing active tracks
    for (let i = active.length - 1; i >= 0; i--) {
      const tr = active[i];
      const predY = tr.lastY + tr.slope;

      // Check if predicted point hits object mask
      const pyInt = Math.round(predY);
      if (pyInt >= 0 && pyInt < normH && mask[pyInt * normW + x]) {
        tr.stagnated = true;
        tr.endX = x - 1;
        active.splice(i, 1);
        continue;
      }

      let bestPeak = null;
      let bestCost = Infinity;
      for (let p = 0; p < peaks.length; p++) {
        const pk = peaks[p];
        if (pk.used) continue;
        const dy = Math.abs(pk.y - predY);
        const allowWin = searchWindow * (1 + tr.gap * 0.35);
        if (dy <= allowWin) {
          const cost = dy - pk.intensity * 1.5;
          if (cost < bestCost) {
            bestCost = cost;
            bestPeak = pk;
          }
        }
      }

      if (bestPeak) {
        bestPeak.used = true;
        // Fill small gap linearly if needed
        if (tr.gap > 0) {
          const startPt = tr.points[tr.points.length - 1];
          const steps = tr.gap + 1;
          for (let g = 1; g < steps; g++) {
            const t = g / steps;
            tr.points.push({
              x: startPt.x + g,
              y: startPt.y + (bestPeak.y - startPt.y) * t,
              intensity: bestPeak.intensity * 0.7,
              width: bestPeak.width,
              interpolated: true,
            });
          }
        }

        const dyStep = bestPeak.y - tr.lastY;
        tr.slope = tr.slope * 0.65 + (dyStep / (tr.gap + 1)) * 0.35;
        tr.lastY = bestPeak.y;
        tr.gap = 0;
        tr.points.push({
          x,
          y: bestPeak.y,
          intensity: bestPeak.intensity,
          width: bestPeak.width,
          interpolated: false,
        });
      } else {
        tr.gap++;
        if (tr.gap > maxGap) {
          tr.endX = x - tr.gap;
          active.splice(i, 1);
        }
      }
    }

    // 2. Seed new tracks in upstream zone (or re-emergent tracks if under maxStreams)
    if (x <= seedEnd || (x > objBounds.xTrail && x < objBounds.xTrail + normW * 0.08 && tracks.length < maxStreams * 1.3)) {
      for (let p = 0; p < peaks.length; p++) {
        const pk = peaks[p];
        if (pk.used) continue;
        // Check spacing against active tracks
        let tooClose = false;
        for (let a = 0; a < active.length; a++) {
          if (Math.abs(active[a].lastY - pk.y) < minSpacing) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose && active.length < maxStreams) {
          pk.used = true;
          const tr = {
            id: tracks.length,
            startX: x,
            endX: x,
            lastY: pk.y,
            slope: 0,
            gap: 0,
            stagnated: false,
            points: [{
              x,
              y: pk.y,
              intensity: pk.intensity,
              width: pk.width,
              interpolated: false,
            }],
          };
          tracks.push(tr);
          active.push(tr);
        }
      }
    }
  }

  for (const tr of active) {
    tr.endX = normW - 1;
  }

  // Filter out short noise fragments
  const minLen = Math.max(16, Math.round(normW * 0.14));
  return tracks
    .filter((tr) => tr.points.length >= minLen)
    .sort((a, b) => a.points[0].y - b.points[0].y);
}

/**
 * Compute per-point smoothed slope, curvature, and high-frequency turbulence waviness
 * for each streamline.
 */
function analyzeStreamlineKinematics(tracks, objBounds, normW) {
  const allAngles = [];
  let curvatureSum = 0;
  let curvatureCount = 0;
  let jerkSum = 0;
  let jerkCount = 0;

  let upWidthSum = 0, upWidthCount = 0;
  let downWidthSum = 0, downWidthCount = 0;
  let downWavinessSum = 0, downWavinessCount = 0;

  let survivedCount = 0;
  let upstreamCount = 0;
  let netDeltaYSum = 0;
  let netDeltaYCount = 0;

  for (const tr of tracks) {
    const pts = tr.points;
    const n = pts.length;
    const isUpstream = tr.startX <= objBounds.xLead * 0.65;
    if (isUpstream) upstreamCount++;
    if (isUpstream && tr.endX >= normW * 0.82) survivedCount++;

    // Smooth y(x) with a 9-point moving average for clean derivative estimation
    const ySmooth = new Float32Array(n);
    const yVerySmooth = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s1 = 0, c1 = 0;
      for (let k = -4; k <= 4; k++) {
        const idx = i + k;
        if (idx >= 0 && idx < n) { s1 += pts[idx].y; c1++; }
      }
      ySmooth[i] = s1 / c1;

      let s2 = 0, c2 = 0;
      for (let k = -9; k <= 9; k++) {
        const idx = i + k;
        if (idx >= 0 && idx < n) { s2 += pts[idx].y; c2++; }
      }
      yVerySmooth[i] = s2 / c2;
    }

    let prevKappa = 0;
    for (let i = 2; i < n - 2; i++) {
      const dx = pts[i + 2].x - pts[i - 2].x || 4;
      const dy = ySmooth[i + 2] - ySmooth[i - 2];
      const slope = dy / dx;
      const angleDeg = Math.abs(Math.atan(slope) * (180 / Math.PI));
      allAngles.push(angleDeg);

      const d2y = ySmooth[i + 1] - 2 * ySmooth[i] + ySmooth[i - 1];
      const kappa = Math.abs(d2y) / Math.pow(1 + slope * slope, 1.5);
      pts[i].angleDeg = Math.atan(slope) * (180 / Math.PI);
      pts[i].kappa = kappa;

      curvatureSum += kappa;
      curvatureCount++;

      if (i > 2) {
        jerkSum += Math.abs(kappa - prevKappa);
        jerkCount++;
      }
      prevKappa = kappa;

      const x = pts[i].x;
      if (x < objBounds.xLead) {
        upWidthSum += pts[i].width;
        upWidthCount++;
      } else if (x > objBounds.xTrail) {
        downWidthSum += pts[i].width;
        downWidthCount++;
        // High-frequency waviness = deviation from heavily smoothed centerline
        const hf = Math.abs(pts[i].y - yVerySmooth[i]);
        downWavinessSum += hf;
        downWavinessCount++;
      }
    }
    pts[0].angleDeg = pts[2]?.angleDeg || 0;
    pts[0].kappa = 0;
    pts[1].angleDeg = pts[2]?.angleDeg || 0;
    pts[1].kappa = 0;
    pts[n - 1].angleDeg = pts[n - 3]?.angleDeg || 0;
    pts[n - 1].kappa = 0;
    pts[n - 2].angleDeg = pts[n - 3]?.angleDeg || 0;
    pts[n - 2].kappa = 0;

    // Net downwash for streamlines passing within 1.5*H_obj of object center
    if (isUpstream && tr.endX > objBounds.xTrail + objBounds.chord * 0.25) {
      const yUp = pts[0].y;
      const yDown = pts[n - 1].y;
      if (Math.abs(yUp - objBounds.yCenter) < objBounds.height * 1.6) {
        netDeltaYSum += (yDown - yUp);
        netDeltaYCount++;
      }
    }
  }

  allAngles.sort((a, b) => a - b);
  const maxDeflectionDeg = allAngles.length > 0
    ? allAngles[Math.min(allAngles.length - 1, Math.floor(allAngles.length * 0.97))]
    : 0;
  const meanCurvature = curvatureCount > 0 ? curvatureSum / curvatureCount : 0;
  const meanJerk = jerkCount > 0 ? jerkSum / jerkCount : 0;
  const upWidth = upWidthCount > 0 ? upWidthSum / upWidthCount : 3.5;
  const downWidth = downWidthCount > 0 ? downWidthSum / downWidthCount : upWidth;
  const diffusionRatio = downWidth / Math.max(1, upWidth);
  const downstreamWaviness = downWavinessCount > 0 ? downWavinessSum / downWavinessCount : 0;
  const survivalRatio = upstreamCount > 0 ? survivedCount / upstreamCount : 1;
  const netDownwashPx = netDeltaYCount > 0 ? netDeltaYSum / netDeltaYCount : 0;

  return {
    maxDeflectionDeg,
    meanCurvature,
    meanJerk,
    diffusionRatio,
    downstreamWaviness,
    survivalRatio,
    netDownwashPx,
  };
}

/**
 * Analyze wake width behind trailing edge and estimate flow separation point.
 */
function analyzeWakeAndSeparation(tracks, smoke, mask, objBounds, normW, normH) {
  const wakeStart = Math.min(normW - 2, objBounds.xTrail + 2);
  const wakeEnd = Math.min(normW - 1, Math.round(objBounds.xTrail + objBounds.chord * 1.15));

  // Build quick lookup of streamline y at each x
  const colY = Array.from({ length: normW }, () => []);
  for (const tr of tracks) {
    for (const pt of tr.points) {
      const xi = Math.round(pt.x);
      if (xi >= 0 && xi < normW) colY[xi].push(pt.y);
    }
  }
  for (let x = 0; x < normW; x++) colY[x].sort((a, b) => a - b);

  let wakeGapSum = 0;
  let wakeGapMax = 0;
  let wakeSamples = 0;
  const wakeBand = [];

  for (let x = wakeStart; x <= wakeEnd; x++) {
    const ys = colY[x];
    // Find nearest streamline above and below object center
    let upperY = 0;
    let lowerY = normH - 1;
    let foundUp = false;
    let foundLow = false;

    for (let i = 0; i < ys.length; i++) {
      if (ys[i] <= objBounds.yCenter) {
        upperY = ys[i];
        foundUp = true;
      } else {
        lowerY = ys[i];
        foundLow = true;
        break;
      }
    }

    if (foundUp && foundLow) {
      const gap = Math.max(0, lowerY - upperY);
      wakeGapSum += gap;
      if (gap > wakeGapMax) wakeGapMax = gap;
      wakeSamples++;
      wakeBand.push({ x, yTop: upperY, yBot: lowerY });
    }
  }

  const avgWakeHeight = wakeSamples > 0 ? wakeGapSum / wakeSamples : objBounds.height;
  const wakeToObjectRatio = avgWakeHeight / Math.max(8, objBounds.height);

  // Estimate separation point (% of chord) by checking where nearest upper/lower streamlines
  // diverge significantly (> 0.18 * H_obj) from the object's contour
  let sepPct = 100;
  if (objBounds.detected && objBounds.chord > 12) {
    for (let x = objBounds.xLead + Math.round(objBounds.chord * 0.15); x <= objBounds.xTrail; x++) {
      const topObj = objBounds.colTop[x];
      const botObj = objBounds.colBot[x];
      if (topObj < 0 || botObj < 0) continue;
      const ys = colY[x];
      let nearestTopDist = Infinity;
      let nearestBotDist = Infinity;
      for (const y of ys) {
        if (y < topObj) nearestTopDist = Math.min(nearestTopDist, topObj - y);
        if (y > botObj) nearestBotDist = Math.min(nearestBotDist, y - botObj);
      }
      const sepThresh = Math.max(12, objBounds.height * 0.28);
      if (nearestTopDist > sepThresh || nearestBotDist > sepThresh) {
        sepPct = Math.round(((x - objBounds.xLead) / objBounds.chord) * 100);
        break;
      }
    }
  }

  return {
    avgWakeHeight,
    wakeGapMax,
    wakeToObjectRatio,
    separationChordPct: Math.max(5, Math.min(100, sepPct)),
    wakeBand,
  };
}

/**
 * Estimate 2D Velocity (V / V_inf) and Pressure Coefficient (Cp = 1 - (V/V_inf)^2)
 * using streamtube continuity: V/V_inf = dy_inf / dy(x).
 */
function computeFlowField(tracks, mask, normW, normH, objBounds) {
  const gridCols = 48;
  const gridRows = 32;
  const cellW = normW / gridCols;
  const cellH = normH / gridRows;

  // Estimate upstream nominal spacing between adjacent tracks
  const upTracks = tracks.filter((tr) => tr.startX <= normW * 0.2);
  let nominalSpacing = normH / Math.max(4, upTracks.length + 1);
  if (upTracks.length >= 2) {
    const diffs = [];
    for (let i = 1; i < upTracks.length; i++) {
      diffs.push(Math.abs(upTracks[i].points[0].y - upTracks[i - 1].points[0].y));
    }
    diffs.sort((a, b) => a - b);
    nominalSpacing = Math.max(4, diffs[Math.floor(diffs.length / 2)]);
  }

  // Sample local spacing at each column x
  const colPts = Array.from({ length: normW }, () => []);
  for (const tr of tracks) {
    for (const pt of tr.points) {
      const xi = Math.round(pt.x);
      if (xi >= 0 && xi < normW) colPts[xi].push(pt.y);
    }
  }
  for (let x = 0; x < normW; x++) colPts[x].sort((a, b) => a - b);

  const velGrid = new Float32Array(gridCols * gridRows).fill(1.0);
  const cpGrid = new Float32Array(gridCols * gridRows).fill(0.0);
  let maxVelocityRatio = 1.0;
  let minCp = 0.0;

  for (let gy = 0; gy < gridRows; gy++) {
    const cy = (gy + 0.5) * cellH;
    for (let gx = 0; gx < gridCols; gx++) {
      const cx = Math.min(normW - 1, Math.round((gx + 0.5) * cellW));
      const idx = gy * gridCols + gx;

      if (mask[Math.round(cy) * normW + cx]) {
        velGrid[idx] = 0;
        cpGrid[idx] = 1;
        continue;
      }

      const ys = colPts[cx];
      if (ys.length < 2) continue;

      // Find enclosing streamlines
      let above = -1, below = -1;
      for (let i = 0; i < ys.length; i++) {
        if (ys[i] <= cy) above = ys[i];
        else { below = ys[i]; break; }
      }

      if (above >= 0 && below >= 0) {
        const dy = Math.max(2, below - above);
        // Check if object is between above and below (wake/stagnation)
        const objInBetween = objBounds.detected &&
          cx >= objBounds.xLead && cx <= objBounds.xTrail + objBounds.chord * 0.7 &&
          above <= objBounds.yCenter && below >= objBounds.yCenter;

        let vRatio = objInBetween ? 0.35 : nominalSpacing / dy;
        vRatio = Math.max(0.25, Math.min(2.2, vRatio));
        velGrid[idx] = vRatio;
        const cp = 1 - vRatio * vRatio;
        cpGrid[idx] = cp;

        if (vRatio > maxVelocityRatio) maxVelocityRatio = vRatio;
        if (cp < minCp) minCp = cp;
      }
    }
  }

  return {
    gridCols,
    gridRows,
    velGrid,
    cpGrid,
    maxVelocityRatio,
    minCp,
  };
}

/**
 * Compute final Aerodynamicity Score (0-100), Grade, Drag Class, and Engineering Feedback.
 */
function scoreAerodynamics(kinematics, wake, flowField, tracks, objBounds) {
  // 1. Wake Compactness (0-100): Ideal wakeToObjectRatio <= 0.55; > 1.8 is very bluff
  const rWake = wake.wakeToObjectRatio;
  const wakeScore = Math.max(0, Math.min(100, Math.round(115 - (rWake - 0.35) * 62)));

  // 2. Laminar Coherence (0-100): penalize diffusionRatio > 1.15, waviness, and breakup
  const diffPenalty = Math.max(0, (kinematics.diffusionRatio - 1.08) * 45);
  const wavePenalty = Math.min(48, kinematics.downstreamWaviness * 18);
  const breakupPenalty = Math.max(0, (1 - kinematics.survivalRatio) * 35);
  const laminarScore = Math.max(0, Math.min(100, Math.round(100 - diffPenalty - wavePenalty - breakupPenalty)));

  // 3. Streamline Smoothness (0-100): penalize sharp deflection & high curvature/jerk
  const deflPenalty = Math.max(0, (kinematics.maxDeflectionDeg - 10) * 1.15);
  const curvPenalty = Math.min(35, kinematics.meanCurvature * 280);
  const jerkPenalty = Math.min(25, kinematics.meanJerk * 360);
  const smoothnessScore = Math.max(0, Math.min(100, Math.round(100 - deflPenalty - curvPenalty - jerkPenalty)));

  // 4. Flow Attachment & Recovery (0-100)
  const sepScore = wake.separationChordPct; // 0..100
  const attachScore = Math.max(0, Math.min(100, Math.round(0.65 * sepScore + 0.35 * (kinematics.survivalRatio * 100))));

  const overall = Math.round(
    0.35 * wakeScore +
    0.25 * laminarScore +
    0.25 * smoothnessScore +
    0.15 * attachScore
  );

  let grade = 'F';
  if (overall >= 90) grade = 'A+';
  else if (overall >= 82) grade = 'A';
  else if (overall >= 70) grade = 'B';
  else if (overall >= 55) grade = 'C';
  else if (overall >= 40) grade = 'D';

  let dragClass = 'High-Drag Bluff Body';
  if (overall >= 85) dragClass = 'Ultra-Low Drag (Streamlined)';
  else if (overall >= 70) dragClass = 'Low-Drag (Semi-Streamlined)';
  else if (overall >= 52) dragClass = 'Moderate Drag';

  // Generate actionable aerodynamic engineering insights
  const insights = [];
  if (tracks.length < 4) {
    insights.push({
      type: 'warning',
      text: 'Few smoke streaks detected. Try adjusting the Threshold / Contrast sliders or Smoke Polarity.',
    });
  }
  if (rWake > 1.25) {
    insights.push({
      type: 'critical',
      text: `Wide recirculation wake detected (${rWake.toFixed(2)}× object height). Tapering the trailing edge (boat-tailing) will delay separation and cut pressure drag.`,
    });
  } else if (rWake <= 0.72) {
    insights.push({
      type: 'good',
      text: `Compact wake (${rWake.toFixed(2)}× object height) indicates clean pressure recovery and low form drag.`,
    });
  }

  if (wake.separationChordPct < 60 && objBounds.detected) {
    insights.push({
      type: 'warning',
      text: `Early flow separation around ~${wake.separationChordPct}% chord. Softening the shoulder curvature or reducing angle of attack can keep flow attached.`,
    });
  } else if (wake.separationChordPct >= 80 && objBounds.detected) {
    insights.push({
      type: 'good',
      text: `Flow stays attached past ~${wake.separationChordPct}% chord, minimizing separated shear-layer losses.`,
    });
  }

  if (kinematics.downstreamWaviness > 1.8 || kinematics.diffusionRatio > 1.45) {
    insights.push({
      type: 'warning',
      text: 'Strong downstream smoke diffusion/waviness detected — characteristic of unsteady vortex shedding or turbulent wake.',
    });
  } else {
    insights.push({
      type: 'good',
      text: 'Smoke filaments remain coherent downstream, indicating largely laminar/steady flow.',
    });
  }

  if (kinematics.maxDeflectionDeg > 36) {
    insights.push({
      type: 'warning',
      text: `Steep leading-edge deflection (${kinematics.maxDeflectionDeg.toFixed(1)}°) suggests a blunt nose stagnation zone. A rounder/elliptical leading edge reduces peak adverse pressure gradients.`,
    });
  }

  if (Math.abs(kinematics.netDownwashPx) > 4) {
    const dir = kinematics.netDownwashPx > 0 ? 'downward (positive lift)' : 'upward (negative lift / downforce)';
    insights.push({
      type: 'info',
      text: `Net ${dir} streamline deflection observed (${Math.abs(kinematics.netDownwashPx).toFixed(1)} px).`,
    });
  }

  return {
    overall,
    grade,
    dragClass,
    subScores: {
      wakeCompactness: wakeScore,
      laminarCoherence: laminarScore,
      streamlineSmoothness: smoothnessScore,
      flowAttachment: attachScore,
    },
    insights,
  };
}

/**
 * Main entry point: analyze a wind-tunnel smoke image on `sourceCanvas`.
 */
export function analyzeSmokeImage(sourceCanvas, userMaskCanvas, options = {}) {
  const prep = prepareNormalizedBuffer(sourceCanvas, options);
  const { imgData, normW, normH } = prep;

  const { lum, smoke } = computeSmokeField(imgData, normW, normH, options);

  // Use user-painted mask if present, otherwise auto-detect
  const customMask = normalizeUserMask(userMaskCanvas, prep);
  let mask, hasObject;
  if (customMask) {
    mask = customMask;
    hasObject = true;
  } else {
    const auto = autoDetectObjectMask(lum, smoke, normW, normH);
    mask = auto.mask;
    hasObject = auto.hasObject;
  }

  const objBounds = extractObjectBounds(mask, normW, normH);
  objBounds.detected = objBounds.detected || hasObject;

  const threshold = options.threshold ?? 0.22;
  const maxStreams = options.maxStreams ?? 24;

  const columns = detectColumnRidges(smoke, mask, normW, normH, threshold);
  const tracks = trackStreamlines(columns, mask, normW, normH, objBounds, maxStreams);
  const kinematics = analyzeStreamlineKinematics(tracks, objBounds, normW);
  const wake = analyzeWakeAndSeparation(tracks, smoke, mask, objBounds, normW, normH);
  const flowField = computeFlowField(tracks, mask, normW, normH, objBounds);
  const assessment = scoreAerodynamics(kinematics, wake, flowField, tracks, objBounds);

  return {
    prep,
    objBounds,
    mask,
    tracks,
    kinematics,
    wake,
    flowField,
    assessment,
    meta: {
      streamCount: tracks.length,
      normW,
      normH,
      usedCustomMask: Boolean(customMask),
    },
  };
}
