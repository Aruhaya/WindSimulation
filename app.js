import { analyzeSmokeImage, normToSource, FLOW_DIRECTIONS } from './analyzer.js';
import { SAMPLE_PRESETS, renderSampleToCanvas } from './samples.js';

const sourceCanvas = document.createElement('canvas');
const userMaskCanvas = document.createElement('canvas');
const mainCanvas = document.getElementById('main-canvas');
const mainCtx = mainCanvas.getContext('2d');

let currentAnalysis = null;
let activePresetId = 'airfoil';
let isDrawingMask = false;
let maskMode = 'none'; // 'none' | 'paint' | 'erase'

const ui = {
  presetList: document.getElementById('preset-list'),
  imageUpload: document.getElementById('image-upload'),
  dropZone: document.getElementById('drop-zone'),
  dropHint: document.getElementById('drop-hint'),
  flowDir: document.getElementById('flow-direction'),
  polarity: document.getElementById('smoke-polarity'),
  threshold: document.getElementById('threshold-slider'),
  thresholdVal: document.getElementById('threshold-val'),
  contrast: document.getElementById('contrast-slider'),
  contrastVal: document.getElementById('contrast-val'),
  maxStreams: document.getElementById('streams-slider'),
  streamsVal: document.getElementById('streams-val'),
  brushSize: document.getElementById('brush-size'),
  brushVal: document.getElementById('brush-val'),
  btnClearMask: document.getElementById('btn-clear-mask'),
  btnExportPng: document.getElementById('btn-export-png'),
  btnExportJson: document.getElementById('btn-export-json'),
  ovStreams: document.getElementById('ov-streams'),
  ovWake: document.getElementById('ov-wake'),
  ovObject: document.getElementById('ov-object'),
  scoreNum: document.getElementById('score-num'),
  gradeBadge: document.getElementById('grade-badge'),
  dragClass: document.getElementById('drag-class'),
  scoreProgress: document.getElementById('score-progress'),
  subWake: document.getElementById('sub-wake'),
  barWake: document.getElementById('bar-wake'),
  subLaminar: document.getElementById('sub-laminar'),
  barLaminar: document.getElementById('bar-laminar'),
  subSmooth: document.getElementById('sub-smooth'),
  barSmooth: document.getElementById('bar-smooth'),
  subAttach: document.getElementById('sub-attach'),
  barAttach: document.getElementById('bar-attach'),
  mWakeRatio: document.getElementById('m-wake-ratio'),
  mSepPct: document.getElementById('m-sep-pct'),
  mDeflection: document.getElementById('m-deflection'),
  mMaxVel: document.getElementById('m-max-vel'),
  mMinCp: document.getElementById('m-min-cp'),
  mDiffusion: document.getElementById('m-diffusion'),
  mStreaks: document.getElementById('m-streaks'),
  mDownwash: document.getElementById('m-downwash'),
  insightsList: document.getElementById('insights-list'),
};

function initPresets() {
  ui.presetList.innerHTML = '';
  for (const p of SAMPLE_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-btn ${p.id === activePresetId ? 'active' : ''}`;
    btn.dataset.id = p.id;
    btn.innerHTML = `<strong>${p.name}</strong><span>${p.subtitle}</span>`;
    btn.addEventListener('click', () => loadPreset(p.id));
    ui.presetList.appendChild(btn);
  }
}

function loadPreset(presetId) {
  activePresetId = presetId;
  for (const btn of ui.presetList.querySelectorAll('.preset-btn')) {
    btn.classList.toggle('active', btn.dataset.id === presetId);
  }
  renderSampleToCanvas(presetId, sourceCanvas);
  resetMaskCanvas();
  runAnalysis();
}

function resetMaskCanvas() {
  userMaskCanvas.width = sourceCanvas.width;
  userMaskCanvas.height = sourceCanvas.height;
  const ctx = userMaskCanvas.getContext('2d');
  ctx.clearRect(0, 0, userMaskCanvas.width, userMaskCanvas.height);
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      // Cap very large photos to max 1200px for crisp display & fast masking
      const maxDisplay = 1200;
      const scale = Math.min(1, maxDisplay / Math.max(img.width, img.height));
      sourceCanvas.width = Math.round(img.width * scale);
      sourceCanvas.height = Math.round(img.height * scale);
      const ctx = sourceCanvas.getContext('2d');
      ctx.drawImage(img, 0, 0, sourceCanvas.width, sourceCanvas.height);

      activePresetId = null;
      for (const btn of ui.presetList.querySelectorAll('.preset-btn')) {
        btn.classList.remove('active');
      }
      resetMaskCanvas();
      runAnalysis();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function getOptions() {
  return {
    flowDirection: ui.flowDir.value || FLOW_DIRECTIONS.LTR,
    polarity: ui.polarity.value || 'bright',
    threshold: parseFloat(ui.threshold.value),
    contrast: parseFloat(ui.contrast.value),
    maxStreams: parseInt(ui.maxStreams.value, 10),
  };
}

function runAnalysis() {
  if (!sourceCanvas.width || !sourceCanvas.height) return;
  currentAnalysis = analyzeSmokeImage(sourceCanvas, userMaskCanvas, getOptions());
  renderViewport();
  updateTelemetry();
}

function getFieldMode() {
  const checked = document.querySelector('input[name="field-overlay"]:checked');
  return checked ? checked.value : 'none';
}

function renderViewport() {
  mainCanvas.width = sourceCanvas.width;
  mainCanvas.height = sourceCanvas.height;
  mainCtx.drawImage(sourceCanvas, 0, 0);

  if (!currentAnalysis) return;
  const { prep, objBounds, mask, tracks, wake, flowField } = currentAnalysis;

  // 1. Velocity or Pressure Field Heatmap
  const fieldMode = getFieldMode();
  if (fieldMode !== 'none') {
    const { gridCols, gridRows, velGrid, cpGrid } = flowField;
    const cellW = prep.normW / gridCols;
    const cellH = prep.normH / gridRows;

    mainCtx.save();
    for (let gy = 0; gy < gridRows; gy++) {
      for (let gx = 0; gx < gridCols; gx++) {
        const idx = gy * gridCols + gx;
        const p0 = normToSource(gx * cellW, gy * cellH, prep);
        const p1 = normToSource((gx + 1) * cellW, (gy + 1) * cellH, prep);
        const rx = Math.min(p0.x, p1.x);
        const ry = Math.min(p0.y, p1.y);
        const rw = Math.abs(p1.x - p0.x) + 1;
        const rh = Math.abs(p1.y - p0.y) + 1;

        if (fieldMode === 'velocity') {
          const v = velGrid[idx]; // ~0.25 .. 2.2
          const t = Math.max(0, Math.min(1, (v - 0.4) / 1.4));
          // Blue (slow) -> Cyan -> Yellow -> Red (fast)
          const hue = (1 - t) * 230;
          mainCtx.fillStyle = `hsla(${hue}, 90%, 50%, 0.28)`;
        } else {
          const cp = cpGrid[idx]; // -3.5 .. +1.0
          const t = Math.max(0, Math.min(1, (cp + 1.5) / 2.5));
          // Blue (low pressure / suction) -> Green -> Red (high pressure stagnation)
          const hue = (1 - t) * 240;
          mainCtx.fillStyle = `hsla(${hue}, 88%, 50%, 0.28)`;
        }
        mainCtx.fillRect(rx, ry, rw, rh);
      }
    }
    mainCtx.restore();
  }

  // 2. Wake & Separation Zone
  if (ui.ovWake.checked && wake.wakeBand.length > 1) {
    mainCtx.save();
    mainCtx.beginPath();
    for (let i = 0; i < wake.wakeBand.length; i++) {
      const pt = normToSource(wake.wakeBand[i].x, wake.wakeBand[i].yTop, prep);
      if (i === 0) mainCtx.moveTo(pt.x, pt.y);
      else mainCtx.lineTo(pt.x, pt.y);
    }
    for (let i = wake.wakeBand.length - 1; i >= 0; i--) {
      const pt = normToSource(wake.wakeBand[i].x, wake.wakeBand[i].yBot, prep);
      mainCtx.lineTo(pt.x, pt.y);
    }
    mainCtx.closePath();
    mainCtx.fillStyle = 'rgba(239, 68, 68, 0.20)';
    mainCtx.fill();
    mainCtx.strokeStyle = 'rgba(248, 113, 113, 0.75)';
    mainCtx.lineWidth = 1.5;
    mainCtx.setLineDash([5, 4]);
    mainCtx.stroke();
    mainCtx.restore();
  }

  // 3. Object Silhouette & Bounds
  if (ui.ovObject.checked && objBounds.detected) {
    // Draw user-painted mask tint or detected silhouette
    mainCtx.save();
    const step = 3;
    mainCtx.fillStyle = 'rgba(168, 85, 247, 0.28)';
    for (let y = 0; y < prep.normH; y += step) {
      for (let x = 0; x < prep.normW; x += step) {
        if (mask[y * prep.normW + x]) {
          const p = normToSource(x, y, prep);
          const sz = (step / prep.scale) + 1;
          mainCtx.fillRect(p.x, p.y, sz, sz);
        }
      }
    }

    // Bounding box
    const tl = normToSource(objBounds.xLead, objBounds.yTop, prep);
    const br = normToSource(objBounds.xTrail, objBounds.yBot, prep);
    mainCtx.strokeStyle = 'rgba(192, 132, 252, 0.85)';
    mainCtx.lineWidth = 1.5;
    mainCtx.setLineDash([4, 4]);
    mainCtx.strokeRect(
      Math.min(tl.x, br.x),
      Math.min(tl.y, br.y),
      Math.abs(br.x - tl.x),
      Math.abs(br.y - tl.y)
    );

    // Separation point marker
    if (wake.separationChordPct < 98) {
      const sepX = objBounds.xLead + (wake.separationChordPct / 100) * objBounds.chord;
      const pTop = normToSource(sepX, objBounds.yTop - 10, prep);
      const pBot = normToSource(sepX, objBounds.yBot + 10, prep);
      mainCtx.strokeStyle = '#fbbf24';
      mainCtx.lineWidth = 2;
      mainCtx.setLineDash([]);
      mainCtx.beginPath();
      mainCtx.moveTo(pTop.x, pTop.y);
      mainCtx.lineTo(pBot.x, pBot.y);
      mainCtx.stroke();
    }
    mainCtx.restore();
  }

  // 4. Detected Smoke Streamlines
  if (ui.ovStreams.checked) {
    mainCtx.save();
    mainCtx.lineCap = 'round';
    mainCtx.lineJoin = 'round';
    for (const tr of tracks) {
      const pts = tr.points;
      for (let i = 1; i < pts.length; i++) {
        const p0 = normToSource(pts[i - 1].x, pts[i - 1].y, prep);
        const p1 = normToSource(pts[i].x, pts[i].y, prep);
        const angle = Math.abs(pts[i].angleDeg || 0);
        const t = Math.min(1, angle / 28);
        // Cyan (smooth) -> Amber (high deflection)
        const hue = 190 - t * 155;
        mainCtx.strokeStyle = `hsla(${hue}, 95%, 60%, 0.88)`;
        mainCtx.lineWidth = 2.1;
        mainCtx.beginPath();
        mainCtx.moveTo(p0.x, p0.y);
        mainCtx.lineTo(p1.x, p1.y);
        mainCtx.stroke();
      }
    }
    mainCtx.restore();
  }
}

function updateTelemetry() {
  if (!currentAnalysis) return;
  const { assessment, wake, kinematics, flowField, meta, objBounds } = currentAnalysis;
  const { overall, grade, dragClass, subScores, insights } = assessment;

  ui.scoreNum.textContent = overall;
  ui.scoreProgress.value = overall;
  ui.gradeBadge.textContent = grade;
  ui.gradeBadge.className = 'grade-badge ' + (overall >= 75 ? 'good' : overall >= 52 ? 'warn' : 'bad');
  ui.dragClass.textContent = dragClass;

  ui.subWake.textContent = `${subScores.wakeCompactness}%`;
  ui.barWake.value = subScores.wakeCompactness;
  ui.subLaminar.textContent = `${subScores.laminarCoherence}%`;
  ui.barLaminar.value = subScores.laminarCoherence;
  ui.subSmooth.textContent = `${subScores.streamlineSmoothness}%`;
  ui.barSmooth.value = subScores.streamlineSmoothness;
  ui.subAttach.textContent = `${subScores.flowAttachment}%`;
  ui.barAttach.value = subScores.flowAttachment;

  ui.mWakeRatio.textContent = `${wake.wakeToObjectRatio.toFixed(2)}×`;
  ui.mSepPct.textContent = objBounds.detected ? `${wake.separationChordPct}% chord` : 'No model';
  ui.mDeflection.textContent = `${kinematics.maxDeflectionDeg.toFixed(1)}°`;
  ui.mMaxVel.textContent = `${flowField.maxVelocityRatio.toFixed(2)}×`;
  ui.mMinCp.textContent = flowField.minCp.toFixed(2);
  ui.mDiffusion.textContent = `${kinematics.diffusionRatio.toFixed(2)}×`;
  ui.mStreaks.textContent = `${meta.streamCount}`;
  ui.mDownwash.textContent = `${kinematics.netDownwashPx.toFixed(1)} px`;

  const iconMap = {
    good: '✅',
    warning: '⚠️',
    critical: '🔴',
    info: 'ℹ️',
  };
  ui.insightsList.innerHTML = '';
  for (const item of insights) {
    const li = document.createElement('li');
    li.className = 'insight-item';
    li.innerHTML = `<span class="insight-icon" aria-hidden="true">${iconMap[item.type] || '•'}</span><span>${item.text}</span>`;
    ui.insightsList.appendChild(li);
  }
}

// Mask painting on mainCanvas
function getCanvasCoords(e) {
  const rect = mainCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * mainCanvas.width,
    y: ((e.clientY - rect.top) / rect.height) * mainCanvas.height,
  };
}

function paintMaskAt(e) {
  if (maskMode === 'none') return;
  const { x, y } = getCanvasCoords(e);
  const ctx = userMaskCanvas.getContext('2d');
  const radius = parseInt(ui.brushSize.value, 10);
  ctx.save();
  ctx.globalCompositeOperation = maskMode === 'erase' ? 'destination-out' : 'source-over';
  ctx.fillStyle = 'rgba(168, 85, 247, 1)';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

mainCanvas.addEventListener('pointerdown', (e) => {
  if (maskMode === 'none') return;
  isDrawingMask = true;
  mainCanvas.setPointerCapture(e.pointerId);
  paintMaskAt(e);
  runAnalysis();
});

mainCanvas.addEventListener('pointermove', (e) => {
  if (!isDrawingMask) return;
  paintMaskAt(e);
  renderViewport();
});

mainCanvas.addEventListener('pointerup', () => {
  if (!isDrawingMask) return;
  isDrawingMask = false;
  runAnalysis();
});

// Controls & Events
ui.imageUpload.addEventListener('change', (e) => {
  if (e.target.files?.[0]) loadImageFile(e.target.files[0]);
});

ui.dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  ui.dropZone.classList.add('drag-over');
  ui.dropHint.hidden = false;
});

ui.dropZone.addEventListener('dragleave', () => {
  ui.dropZone.classList.remove('drag-over');
  ui.dropHint.hidden = true;
});

ui.dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  ui.dropZone.classList.remove('drag-over');
  ui.dropHint.hidden = true;
  if (e.dataTransfer?.files?.[0]) loadImageFile(e.dataTransfer.files[0]);
});

for (const el of [ui.flowDir, ui.polarity]) {
  el.addEventListener('change', runAnalysis);
}

ui.threshold.addEventListener('input', () => {
  ui.thresholdVal.textContent = parseFloat(ui.threshold.value).toFixed(2);
  runAnalysis();
});

ui.contrast.addEventListener('input', () => {
  ui.contrastVal.textContent = `${parseFloat(ui.contrast.value).toFixed(2)}×`;
  runAnalysis();
});

ui.maxStreams.addEventListener('input', () => {
  ui.streamsVal.textContent = ui.maxStreams.value;
  runAnalysis();
});

ui.brushSize.addEventListener('input', () => {
  ui.brushVal.textContent = `${ui.brushSize.value} px`;
});

for (const radio of document.querySelectorAll('input[name="mask-mode"]')) {
  radio.addEventListener('change', (e) => {
    maskMode = e.target.value;
    mainCanvas.style.cursor = maskMode === 'none' ? 'default' : 'crosshair';
  });
}

ui.btnClearMask.addEventListener('click', () => {
  resetMaskCanvas();
  runAnalysis();
});

for (const ov of [ui.ovStreams, ui.ovWake, ui.ovObject, ...document.querySelectorAll('input[name="field-overlay"]')]) {
  ov.addEventListener('change', renderViewport);
}

ui.btnExportPng.addEventListener('click', () => {
  const link = document.createElement('a');
  link.download = `aerosmoke-analysis-${Date.now()}.png`;
  link.href = mainCanvas.toDataURL('image/png');
  link.click();
});

ui.btnExportJson.addEventListener('click', () => {
  if (!currentAnalysis) return;
  const payload = {
    timestamp: new Date().toISOString(),
    options: getOptions(),
    assessment: currentAnalysis.assessment,
    metrics: {
      wakeToObjectRatio: currentAnalysis.wake.wakeToObjectRatio,
      separationChordPct: currentAnalysis.wake.separationChordPct,
      maxDeflectionDeg: currentAnalysis.kinematics.maxDeflectionDeg,
      meanCurvature: currentAnalysis.kinematics.meanCurvature,
      diffusionRatio: currentAnalysis.kinematics.diffusionRatio,
      downstreamWaviness: currentAnalysis.kinematics.downstreamWaviness,
      maxVelocityRatio: currentAnalysis.flowField.maxVelocityRatio,
      minCp: currentAnalysis.flowField.minCp,
      netDownwashPx: currentAnalysis.kinematics.netDownwashPx,
      trackedStreamlines: currentAnalysis.meta.streamCount,
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `aerosmoke-report-${Date.now()}.json`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
});

// Boot
initPresets();
loadPreset('airfoil');
