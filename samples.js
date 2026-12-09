/**
 * Procedural Wind-Tunnel Smoke Streak Sample Generator
 * Generates realistic wind-tunnel test section images (dark wind-tunnel chamber,
 * lit smoke rake streamlines, solid model silhouette, and realistic wake/vortex physics)
 * so users can test and benchmark the analyzer immediately without an external photo.
 */

export const SAMPLE_PRESETS = [
  {
    id: 'airfoil',
    name: 'Streamlined Airfoil',
    subtitle: 'Attached laminar flow, narrow wake',
  },
  {
    id: 'car',
    name: 'Fastback Car Profile',
    subtitle: 'Moderate rear-deck separation',
  },
  {
    id: 'cylinder',
    name: 'Circular Cylinder',
    subtitle: 'Kármán vortex street & wide wake',
  },
  {
    id: 'bluff',
    name: 'Bluff Flat Plate',
    subtitle: 'Severe separation & high pressure drag',
  },
];

export function renderSampleToCanvas(presetId, canvas) {
  const W = 800;
  const H = 480;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Dark wind-tunnel chamber background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#070b12');
  bg.addColorStop(0.5, '#0b111c');
  bg.addColorStop(1, '#070b12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle test-section grid lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  for (let x = 40; x < W; x += 40) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 40; y < H; y += 40) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }

  const numStreams = 19;
  const yStart = 38;
  const yEnd = H - 38;
  const dy = (yEnd - yStart) / (numStreams - 1);

  if (presetId === 'airfoil') {
    drawAirfoilSample(ctx, W, H, numStreams, yStart, dy);
  } else if (presetId === 'car') {
    drawCarSample(ctx, W, H, numStreams, yStart, dy);
  } else if (presetId === 'cylinder') {
    drawCylinderSample(ctx, W, H, numStreams, yStart, dy);
  } else {
    drawBluffSample(ctx, W, H, numStreams, yStart, dy);
  }
}

function drawSmokeStreak(ctx, points, baseAlpha = 0.85, baseWidth = 2.6) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const w = p1.width ?? baseWidth;
    const a = p1.alpha ?? baseAlpha;

    // Outer glow
    ctx.strokeStyle = `rgba(180, 230, 255, ${a * 0.22})`;
    ctx.lineWidth = w * 2.4;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();

    // Core filament
    ctx.strokeStyle = `rgba(235, 248, 255, ${a})`;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawAirfoilSample(ctx, W, H, numStreams, yStart, dy) {
  const xLead = 210;
  const chord = 320;
  const cy = H * 0.52;
  const halfThick = 34;

  // Potential-like smooth deflection around NACA-like teardrop
  for (let s = 0; s < numStreams; s++) {
    const y0 = yStart + s * dy;
    const dist = y0 - cy;
    if (Math.abs(dist) < 5) continue; // stagnation streamline hits nose
    const pts = [];
    for (let x = 0; x < W; x += 6) {
      const t = (x - xLead) / chord;
      let shift = 0;
      let downwash = 0;
      if (t > -0.35 && t < 1.35) {
        // Smooth bump peaking at 30% chord
        const u = Math.max(0, Math.min(1, t));
        const profile = t >= 0 && t <= 1
          ? 2.2 * halfThick * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * u * u * u * u) * 2.3
          : 0;
        const influence = Math.exp(-Math.abs(dist) / 72);
        const leadFade = t < 0 ? Math.exp(-Math.pow(t * 4.5, 2)) * halfThick * 0.45 : 0;
        const trailFade = t > 1 ? Math.exp(-Math.pow((t - 1) * 4, 2)) * halfThick * 0.2 : 0;
        const sign = dist >= 0 ? 1 : -1;
        shift = sign * (profile + leadFade + trailFade) * influence;
      }
      // Slight gentle downwash for lift
      if (x > xLead) {
        const prog = Math.min(1, (x - xLead) / (chord * 1.3));
        downwash = 9 * prog * Math.exp(-Math.abs(dist) / 140);
      }
      pts.push({
        x,
        y: y0 + shift + downwash,
        width: 2.3 + (x > xLead + chord ? 0.3 : 0),
        alpha: 0.88,
      });
    }
    drawSmokeStreak(ctx, pts);
  }

  // Draw solid airfoil body
  ctx.fillStyle = '#111622';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const u = i / 60;
    const x = xLead + u * chord;
    const yt = 5 * 0.18 * chord * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * u * u * u * u);
    const camber = -10 * Math.sin(Math.PI * u);
    if (i === 0) ctx.moveTo(x, cy);
    else ctx.lineTo(x, cy + camber - yt);
  }
  for (let i = 60; i >= 0; i--) {
    const u = i / 60;
    const x = xLead + u * chord;
    const yt = 5 * 0.18 * chord * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * u * u * u * u);
    const camber = -10 * Math.sin(Math.PI * u);
    ctx.lineTo(x, cy + camber + yt * 0.8);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function drawCarSample(ctx, W, H, numStreams, yStart, dy) {
  const xLead = 190;
  const chord = 330;
  const groundY = H * 0.72;
  const carHeight = 96;

  for (let s = 0; s < numStreams; s++) {
    const y0 = yStart + s * dy;
    if (y0 > groundY + 18) continue;
    const pts = [];
    for (let x = 0; x < W; x += 6) {
      let y = y0;
      let width = 2.4;
      let alpha = 0.85;

      // Upper streamlines deflect over hood & roof, slight wake turbulence behind trunk
      if (y0 <= groundY - 8) {
        const relH = Math.max(0, groundY - y0);
        const inf = Math.exp(-relH / 115);
        if (x > xLead - 45 && x < xLead + chord) {
          const u = Math.max(0, Math.min(1, (x - xLead) / chord));
          const roof = u < 0.25 ? u / 0.25 * 0.55 : u < 0.62 ? 0.55 + (u - 0.25) / 0.37 * 0.45 : 1 - (u - 0.62) / 0.38 * 0.35;
          y -= carHeight * roof * inf * 0.88;
        } else if (x >= xLead + chord) {
          const dx = x - (xLead + chord);
          const decay = Math.exp(-dx / 210);
          y -= carHeight * 0.65 * inf * decay;
          if (relH < carHeight * 1.1) {
            // Wake waviness & diffusion
            y += Math.sin(dx * 0.08 + s * 1.3) * 5.5 * inf;
            width = 3.8;
            alpha = 0.62;
          }
        }
      }
      pts.push({ x, y, width, alpha });
    }
    drawSmokeStreak(ctx, pts);
  }

  // Draw ground plane
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, groundY, W, H - groundY);
  ctx.strokeStyle = '#334155';
  ctx.beginPath(); ctx.moveTo(0, groundY); ctx.lineTo(W, groundY); ctx.stroke();

  // Draw fastback car silhouette
  ctx.fillStyle = '#111622';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(xLead, groundY - 12);
  ctx.quadraticCurveTo(xLead + 12, groundY - 46, xLead + 85, groundY - 52); // hood
  ctx.lineTo(xLead + 150, groundY - carHeight); // windshield
  ctx.lineTo(xLead + 245, groundY - carHeight + 4); // roof
  ctx.lineTo(xLead + chord, groundY - 58); // fastback rear
  ctx.lineTo(xLead + chord, groundY - 12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function drawCylinderSample(ctx, W, H, numStreams, yStart, dy) {
  const cx = 250;
  const cy = H * 0.5;
  const R = 54;

  for (let s = 0; s < numStreams; s++) {
    const y0 = yStart + s * dy;
    const dist = y0 - cy;
    const absDist = Math.abs(dist);
    const sign = dist >= 0 ? 1 : -1;
    const pts = [];

    if (absDist < R * 0.55) {
      // Stagnation streamlines terminate at leading face
      for (let x = 0; x <= cx - R * 0.85; x += 6) {
        pts.push({ x, y: y0 + sign * Math.max(0, (x - (cx - 120)) / 120) * 14, width: 2.5, alpha: 0.85 });
      }
      drawSmokeStreak(ctx, pts);
      continue;
    }

    for (let x = 0; x < W; x += 6) {
      let y = y0;
      let width = 2.4;
      let alpha = 0.86;

      if (x < cx) {
        const dx = cx - x;
        const push = Math.exp(-Math.pow(dx / (R * 1.9), 2)) * R * 1.15 * Math.exp(-absDist / (R * 2.2));
        y += sign * push;
      } else {
        // Separated shear layer + Kármán vortex street oscillation
        const dx = x - cx;
        const wakeSpread = R * 1.25 * Math.exp(-absDist / (R * 2.4));
        const vortex = absDist < R * 2.1
          ? Math.sin(dx * 0.055 + (sign > 0 ? 0 : Math.PI)) * (14 * Math.exp(-absDist / (R * 2.0))) * Math.min(1, dx / 70)
          : 0;
        y += sign * wakeSpread + vortex;
        if (absDist < R * 1.9) {
          width = 2.6 + Math.min(3.5, dx / 95);
          alpha = Math.max(0.38, 0.86 - dx / 750);
        }
      }
      pts.push({ x, y, width, alpha });
    }
    drawSmokeStreak(ctx, pts);
  }

  // Draw solid cylinder
  ctx.fillStyle = '#0e131e';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawBluffSample(ctx, W, H, numStreams, yStart, dy) {
  const xPlate = 230;
  const plateW = 34;
  const plateH = 150;
  const cy = H * 0.5;
  const halfH = plateH / 2;

  for (let s = 0; s < numStreams; s++) {
    const y0 = yStart + s * dy;
    const dist = y0 - cy;
    const absDist = Math.abs(dist);
    const sign = dist >= 0 ? 1 : -1;
    const pts = [];

    if (absDist < halfH * 0.72) {
      // Blocked by flat plate face
      for (let x = 0; x <= xPlate - 4; x += 6) {
        const approach = Math.max(0, 1 - (xPlate - x) / 110);
        pts.push({
          x,
          y: y0 + sign * approach * approach * 26,
          width: 2.8,
          alpha: 0.8,
        });
      }
      drawSmokeStreak(ctx, pts);
      continue;
    }

    for (let x = 0; x < W; x += 6) {
      let y = y0;
      let width = 2.5;
      let alpha = 0.84;

      if (x < xPlate) {
        const dx = xPlate - x;
        const push = Math.exp(-Math.pow(dx / 95, 2)) * 54 * Math.exp(-(absDist - halfH * 0.6) / 95);
        y += sign * push;
      } else {
        const dx = x - xPlate;
        // Wide separated wake
        const expansion = (56 + Math.min(34, dx * 0.08)) * Math.exp(-(absDist - halfH * 0.6) / 115);
        const turb = absDist < halfH * 2.1
          ? Math.sin(dx * 0.075 + s * 1.7) * 11 * Math.min(1, dx / 60)
          : 0;
        y += sign * expansion + turb;
        if (absDist < halfH * 1.8) {
          width = 3.2 + Math.min(4.2, dx / 80);
          alpha = Math.max(0.32, 0.84 - dx / 620);
        }
      }
      pts.push({ x, y, width, alpha });
    }
    drawSmokeStreak(ctx, pts);
  }

  // Draw solid flat plate / bluff block
  ctx.fillStyle = '#0d121c';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.fillRect(xPlate, cy - halfH, plateW, plateH);
  ctx.strokeRect(xPlate, cy - halfH, plateW, plateH);
}
