import Phaser from 'phaser';
import { PART_TIERS, PartTierDef } from '../config/parts';

/**
 * Generates crisp 2x-oversampled procedural canvas textures for all 8
 * industrial scrap parts and lightweight particle/glow sprites.
 * Zero external image assets required.
 */

export function partTextureKey(tier: number): string {
  return `scrap_part_${tier}`;
}

export function generateAllTextures(scene: Phaser.Scene): void {
  for (const def of PART_TIERS) {
    generatePartTexture(scene, def);
  }
  generateParticleTextures(scene);
}

function generatePartTexture(scene: Phaser.Scene, def: PartTierDef): void {
  const key = partTextureKey(def.tier);
  if (scene.textures.exists(key)) return;

  // Render at 2x resolution so circles, rivets, and gear teeth look razor sharp at any DPI.
  const scale = 2;
  const pad = 8;
  const size = Math.ceil((def.radius + pad) * 2 * scale);
  const canvasTex = scene.textures.createCanvas(key, size, size);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();
  const cx = size / 2;
  const cy = size / 2;
  const r = def.radius * scale;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Subtle ambient rim shadow inside canvas margin for crisp depth
  ctx.beginPath();
  ctx.arc(0, 2, r + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fill();

  switch (def.shape) {
    case 'bolt':
      drawBolt(ctx, r, def);
      break;
    case 'nut':
      drawNut(ctx, r, def);
      break;
    case 'gear':
      drawGear(ctx, r, def);
      break;
    case 'spring':
      drawSpring(ctx, r, def);
      break;
    case 'battery':
      drawBattery(ctx, r, def);
      break;
    case 'piston':
      drawPiston(ctx, r, def);
      break;
    case 'core':
      drawCore(ctx, r, def);
      break;
    case 'titan_head':
      drawTitanHead(ctx, r, def);
      break;
  }

  // Subtle industrial micro-scratches / patina specs across every part
  drawMetalWear(ctx, r, def.tier + 17);

  ctx.restore();
  canvasTex.refresh();
}

function drawCircleBase(
  ctx: CanvasRenderingContext2D,
  r: number,
  def: PartTierDef,
  innerFill = true
): void {
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.34, r * 0.08, 0, 0, r);
  grad.addColorStop(0, def.accent);
  grad.addColorStop(0.28, def.color);
  grad.addColorStop(0.88, def.secondaryColor);
  grad.addColorStop(1, def.outline);

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  if (innerFill) {
    ctx.fillStyle = grad;
    ctx.fill();
  }
  ctx.lineWidth = Math.max(4, r * 0.11);
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Top-left bevel sheen
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.87, Math.PI * 1.05, Math.PI * 1.85);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = Math.max(2, r * 0.055);
  ctx.stroke();
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  sides: number,
  radius: number,
  rotation = 0
): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rotation + (i / sides) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawBolt(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  // Chunky washer-backed hex bolt head
  drawCircleBase(ctx, r, def);

  drawPolygon(ctx, 6, r * 0.72, Math.PI / 6);
  const hexGrad = ctx.createLinearGradient(-r * 0.5, -r * 0.5, r * 0.5, r * 0.5);
  hexGrad.addColorStop(0, def.accent);
  hexGrad.addColorStop(0.5, def.color);
  hexGrad.addColorStop(1, def.secondaryColor);
  ctx.fillStyle = hexGrad;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Center recessed socket & slot
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = '#25323b';
  ctx.fill();
  ctx.strokeStyle = '#9bb5c7';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.strokeStyle = '#121a20';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(-r * 0.24, -r * 0.14);
  ctx.lineTo(r * 0.24, r * 0.14);
  ctx.stroke();
}

function drawNut(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  // Outer brass flange circle
  drawCircleBase(ctx, r, def);

  // Inner hex face
  drawPolygon(ctx, 6, r * 0.78, 0);
  const g = ctx.createLinearGradient(-r * 0.6, -r * 0.6, r * 0.6, r * 0.6);
  g.addColorStop(0, def.accent);
  g.addColorStop(0.45, def.color);
  g.addColorStop(1, def.secondaryColor);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Machined thread rings
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.4, 0, Math.PI * 2);
  ctx.fillStyle = '#2b1f0d';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#5e3d11';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
  ctx.fillStyle = '#15191f';
  ctx.fill();

  // Specular brass corner pips
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r * 0.61, Math.sin(a) * r * 0.61, r * 0.05, 0, Math.PI * 2);
    ctx.fillStyle = i < 3 ? 'rgba(255,244,200,0.65)' : 'rgba(40,24,6,0.5)';
    ctx.fill();
  }
}

function drawGear(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  // Base dark backing ring fills collider silhouette cleanly
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
  ctx.fillStyle = def.outline;
  ctx.fill();

  // Outer machined teeth extending to full radius r
  const teeth = 10;
  ctx.beginPath();
  for (let i = 0; i < teeth; i++) {
    const baseA = (i / teeth) * Math.PI * 2;
    const step = (Math.PI * 2) / teeth;
    const rIn = r * 0.78;
    const rOut = r * 0.98;
    const pts: readonly [number, number][] = [
      [baseA, rIn],
      [baseA + step * 0.15, rOut],
      [baseA + step * 0.45, rOut],
      [baseA + step * 0.6, rIn],
    ];
    pts.forEach(([ang, rad], idx) => {
      const x = Math.cos(ang) * rad;
      const y = Math.sin(ang) * rad;
      if (i === 0 && idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  }
  ctx.closePath();

  const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.28, r * 0.1, 0, 0, r);
  grad.addColorStop(0, def.accent);
  grad.addColorStop(0.32, def.color);
  grad.addColorStop(0.85, def.secondaryColor);
  grad.addColorStop(1, def.outline);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Inner recessed gear web
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
  ctx.fillStyle = '#3b1c10';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // 4 cutouts / spokes
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36, r * 0.11, 0, Math.PI * 2);
    ctx.fillStyle = '#1b1e23';
    ctx.fill();
    ctx.strokeStyle = def.accent;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Center axle hub
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
  ctx.fillStyle = '#d4d8dc';
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.1, 0, Math.PI * 2);
  ctx.fillStyle = '#1e2226';
  ctx.fill();
}

function drawSpring(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  // Armored cylindrical housing containing an emerald/copper industrial coil spring
  drawCircleBase(ctx, r, def);

  // Dark inner recess
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
  ctx.fillStyle = '#0e241c';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Heavy zigzag coil wraps
  const coils = 4;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
  ctx.clip();

  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    const top = -r * 0.52;
    const step = (r * 1.04) / coils;
    for (let i = 0; i <= coils; i++) {
      const y = top + i * step;
      const x = i % 2 === 0 ? -r * 0.48 : r * 0.48;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = pass === 0 ? '#061710' : def.accent;
    ctx.lineWidth = pass === 0 ? r * 0.24 : r * 0.12;
    ctx.stroke();
  }

  // Spring mid-shade stripe
  ctx.beginPath();
  const top = -r * 0.52;
  const step = (r * 1.04) / coils;
  for (let i = 0; i <= coils; i++) {
    const y = top + i * step;
    const x = i % 2 === 0 ? -r * 0.48 : r * 0.48;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = def.color;
  ctx.lineWidth = r * 0.06;
  ctx.stroke();
  ctx.restore();

  // Top & bottom steel clamp caps
  [-r * 0.58, r * 0.58].forEach((cy) => {
    ctx.fillStyle = '#aeb9be';
    ctx.strokeStyle = def.outline;
    ctx.lineWidth = 3.5;
    roundRectPath(ctx, -r * 0.56, cy - r * 0.13, r * 1.12, r * 0.26, 6);
    ctx.fill();
    ctx.stroke();

    // Clamp rivets
    [-r * 0.36, r * 0.36].forEach((rx) => {
      ctx.beginPath();
      ctx.arc(rx, cy, r * 0.05, 0, Math.PI * 2);
      ctx.fillStyle = '#253138';
      ctx.fill();
    });
  });
}

function drawBattery(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  drawCircleBase(ctx, r, def);

  // Inner dark cell bay
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
  ctx.fillStyle = '#1b2010';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Battery casing body
  const bw = r * 0.92;
  const bh = r * 1.04;
  roundRectPath(ctx, -bw / 2, -bh / 2 + r * 0.06, bw, bh, r * 0.14);
  const bg = ctx.createLinearGradient(-bw / 2, 0, bw / 2, 0);
  bg.addColorStop(0, '#5a6314');
  bg.addColorStop(0.3, def.color);
  bg.addColorStop(0.8, '#8a9914');
  bg.addColorStop(1, '#39400a');
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Terminal cap
  roundRectPath(ctx, -r * 0.22, -bh / 2 - r * 0.1, r * 0.44, r * 0.2, 5);
  ctx.fillStyle = '#cfd6da';
  ctx.fill();
  ctx.stroke();

  // Glowing charge bars
  for (let i = 0; i < 3; i++) {
    const by = r * 0.26 - i * r * 0.24;
    roundRectPath(ctx, -r * 0.3, by - r * 0.08, r * 0.6, r * 0.16, 4);
    ctx.fillStyle = i === 2 ? '#efffb0' : '#8aff38';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#1c2604';
    ctx.stroke();
  }

  // Bold lightning bolt emblem
  ctx.beginPath();
  ctx.moveTo(r * 0.05, -r * 0.28);
  ctx.lineTo(-r * 0.14, r * 0.04);
  ctx.lineTo(r * 0.02, r * 0.04);
  ctx.lineTo(-r * 0.06, r * 0.34);
  ctx.lineTo(r * 0.16, -r * 0.02);
  ctx.lineTo(r * 0.0, -r * 0.02);
  ctx.closePath();
  ctx.fillStyle = '#fff9c4';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#212603';
  ctx.stroke();
}

function drawPiston(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  drawCircleBase(ctx, r, def);

  // Diagonal hazard accent stripe band inside bezel
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#2b1313';
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Subtle industrial ribbing
  ctx.strokeStyle = 'rgba(255, 160, 120, 0.14)';
  ctx.lineWidth = 6;
  for (let x = -r * 1.4; x < r * 1.4; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, -r);
    ctx.lineTo(x + r, r);
    ctx.stroke();
  }
  ctx.restore();

  // Chrome piston rod
  const rodGrad = ctx.createLinearGradient(-r * 0.22, 0, r * 0.22, 0);
  rodGrad.addColorStop(0, '#6e7c85');
  rodGrad.addColorStop(0.35, '#eef5fa');
  rodGrad.addColorStop(0.7, '#99a8b3');
  rodGrad.addColorStop(1, '#444f57');
  ctx.fillStyle = rodGrad;
  ctx.strokeStyle = def.outline;
  ctx.lineWidth = 4;
  ctx.fillRect(-r * 0.18, -r * 0.62, r * 0.36, r * 0.72);
  ctx.strokeRect(-r * 0.18, -r * 0.62, r * 0.36, r * 0.72);

  // Piston crown cap
  roundRectPath(ctx, -r * 0.52, -r * 0.68, r * 1.04, r * 0.26, 8);
  ctx.fillStyle = '#c2ccd4';
  ctx.fill();
  ctx.stroke();

  // Heavy crimson hydraulic cylinder block
  roundRectPath(ctx, -r * 0.56, -r * 0.08, r * 1.12, r * 0.74, 12);
  const cylGrad = ctx.createLinearGradient(-r * 0.56, 0, r * 0.56, 0);
  cylGrad.addColorStop(0, '#691515');
  cylGrad.addColorStop(0.3, '#f05a5a');
  cylGrad.addColorStop(0.75, def.color);
  cylGrad.addColorStop(1, '#4d0e0e');
  ctx.fillStyle = cylGrad;
  ctx.fill();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Pressure gauge dial inside cylinder
  ctx.beginPath();
  ctx.arc(0, r * 0.29, r * 0.2, 0, Math.PI * 2);
  ctx.fillStyle = '#f2ede1';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#241010';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, r * 0.29);
  ctx.lineTo(r * 0.1, r * 0.17);
  ctx.strokeStyle = '#d92121';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Corner bolts
  const boltPos: readonly [number, number][] = [
    [-r * 0.38, r * 0.08],
    [r * 0.38, r * 0.08],
    [-r * 0.38, r * 0.5],
    [r * 0.38, r * 0.5],
  ];
  boltPos.forEach(([bx, by]) => {
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.06, 0, Math.PI * 2);
    ctx.fillStyle = '#d4d9de';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#1f0b0b';
    ctx.stroke();
  });
}

function drawCore(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  drawCircleBase(ctx, r, def);

  // Dark containment housing
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
  ctx.fillStyle = '#0c1f29';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // 6 armored turbine containment fins
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);
    roundRectPath(ctx, r * 0.44, -r * 0.11, r * 0.38, r * 0.22, 5);
    ctx.fillStyle = '#335363';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = def.outline;
    ctx.stroke();

    // Glowing coolant slat
    ctx.fillStyle = '#6cf4ff';
    ctx.fillRect(r * 0.52, -r * 0.04, r * 0.2, r * 0.08);
    ctx.restore();
  }

  // Radiant arc plasma core
  const glow = ctx.createRadialGradient(0, 0, r * 0.04, 0, 0, r * 0.56);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(0.28, '#b8ffff');
  glow.addColorStop(0.62, def.color);
  glow.addColorStop(1, 'rgba(10, 120, 150, 0.2)');
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();

  // Inner magnetic ring & arcs
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
  ctx.strokeStyle = '#d4fdff';
  ctx.lineWidth = 3.5;
  ctx.setLineDash([r * 0.16, r * 0.1]);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = '#e8ffff';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#086075';
  ctx.stroke();
}

function drawTitanHead(ctx: CanvasRenderingContext2D, r: number, def: PartTierDef): void {
  drawCircleBase(ctx, r, def);

  // Heavy chamfered gunmetal/gold mech helmet inside collider circle
  drawPolygon(ctx, 8, r * 0.88, Math.PI / 8);
  const helmGrad = ctx.createLinearGradient(-r * 0.6, -r * 0.7, r * 0.6, r * 0.7);
  helmGrad.addColorStop(0, '#f5d47a');
  helmGrad.addColorStop(0.35, '#8f6b24');
  helmGrad.addColorStop(0.75, '#424952');
  helmGrad.addColorStop(1, '#1d2229');
  ctx.fillStyle = helmGrad;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  // Crown ridge crest
  ctx.beginPath();
  ctx.moveTo(-r * 0.22, -r * 0.76);
  ctx.lineTo(0, -r * 0.88);
  ctx.lineTo(r * 0.22, -r * 0.76);
  ctx.lineTo(r * 0.14, -r * 0.28);
  ctx.lineTo(-r * 0.14, -r * 0.28);
  ctx.closePath();
  ctx.fillStyle = def.color;
  ctx.fill();
  ctx.stroke();

  // Twin side ear comms vents
  [-1, 1].forEach((dir) => {
    roundRectPath(ctx, dir * r * 0.66 - r * 0.12, -r * 0.26, r * 0.24, r * 0.48, 6);
    ctx.fillStyle = '#333a42';
    ctx.fill();
    ctx.stroke();
  });

  // Armored visor recess
  roundRectPath(ctx, -r * 0.56, -r * 0.22, r * 1.12, r * 0.34, 12);
  ctx.fillStyle = '#09141a';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#1b1d21';
  ctx.stroke();

  // Glowing cyan cyclops visor beam
  const visorGlow = ctx.createRadialGradient(0, -r * 0.05, r * 0.05, 0, -r * 0.05, r * 0.5);
  visorGlow.addColorStop(0, '#e0ffff');
  visorGlow.addColorStop(0.35, def.accent);
  visorGlow.addColorStop(1, 'rgba(66, 242, 255, 0.08)');
  roundRectPath(ctx, -r * 0.46, -r * 0.14, r * 0.92, r * 0.18, 8);
  ctx.fillStyle = visorGlow;
  ctx.fill();

  // Bright central optical iris
  ctx.beginPath();
  ctx.arc(0, -r * 0.05, r * 0.13, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Heavy jaw respirator grill
  roundRectPath(ctx, -r * 0.42, r * 0.24, r * 0.84, r * 0.34, 8);
  ctx.fillStyle = '#3a414a';
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = def.outline;
  ctx.stroke();

  for (let i = -2; i <= 2; i++) {
    ctx.fillStyle = '#11161c';
    ctx.fillRect(i * r * 0.13 - 3, r * 0.31, 6, r * 0.2);
  }
}

function drawMetalWear(ctx: CanvasRenderingContext2D, r: number, seed: number): void {
  let s = seed;
  const nextRand = (): number => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
  ctx.clip();

  // Tiny light surface scratches
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 4; i++) {
    const x = (nextRand() - 0.5) * r * 1.1;
    const y = (nextRand() - 0.5) * r * 1.1;
    const a = nextRand() * Math.PI;
    const len = r * (0.12 + nextRand() * 0.18);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }

  // Subtle dark patina flecks
  ctx.fillStyle = 'rgba(18, 12, 8, 0.22)';
  for (let i = 0; i < 6; i++) {
    const x = (nextRand() - 0.5) * r * 1.4;
    const y = (nextRand() - 0.5) * r * 1.4;
    const rad = 1.5 + nextRand() * 2.5;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rad: number
): void {
  const r = Math.min(rad, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function generateParticleTextures(scene: Phaser.Scene): void {
  // Crisp glowing spark dot
  if (!scene.textures.exists('fx_spark')) {
    const tex = scene.textures.createCanvas('fx_spark', 24, 24);
    if (tex) {
      const ctx = tex.getContext();
      const g = ctx.createRadialGradient(12, 12, 1, 12, 12, 12);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,235,140,0.95)');
      g.addColorStop(1, 'rgba(255,140,20,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 24, 24);
      tex.refresh();
    }
  }

  // Cyan electric glow halo
  if (!scene.textures.exists('fx_glow_cyan')) {
    const tex = scene.textures.createCanvas('fx_glow_cyan', 96, 96);
    if (tex) {
      const ctx = tex.getContext();
      const g = ctx.createRadialGradient(48, 48, 4, 48, 48, 48);
      g.addColorStop(0, 'rgba(220,255,255,0.85)');
      g.addColorStop(0.35, 'rgba(42,214,240,0.45)');
      g.addColorStop(1, 'rgba(42,214,240,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 96, 96);
      tex.refresh();
    }
  }

  // Industrial steam / smoke puff
  if (!scene.textures.exists('fx_smoke')) {
    const tex = scene.textures.createCanvas('fx_smoke', 48, 48);
    if (tex) {
      const ctx = tex.getContext();
      const g = ctx.createRadialGradient(24, 24, 2, 24, 24, 24);
      g.addColorStop(0, 'rgba(200,210,216,0.5)');
      g.addColorStop(0.6, 'rgba(130,142,150,0.22)');
      g.addColorStop(1, 'rgba(90,100,108,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 48, 48);
      tex.refresh();
    }
  }

  // Sharp angular spark shard
  if (!scene.textures.exists('fx_shard')) {
    const tex = scene.textures.createCanvas('fx_shard', 20, 8);
    if (tex) {
      const ctx = tex.getContext();
      ctx.fillStyle = '#fff5cc';
      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.lineTo(10, 0);
      ctx.lineTo(20, 4);
      ctx.lineTo(10, 8);
      ctx.closePath();
      ctx.fill();
      tex.refresh();
    }
  }

  // Oxidized rust flake particle
  if (!scene.textures.exists('fx_rust')) {
    const tex = scene.textures.createCanvas('fx_rust', 16, 16);
    if (tex) {
      const ctx = tex.getContext();
      ctx.fillStyle = '#cf5c23';
      ctx.beginPath();
      ctx.moveTo(2, 6);
      ctx.lineTo(9, 1);
      ctx.lineTo(15, 7);
      ctx.lineTo(11, 14);
      ctx.lineTo(3, 12);
      ctx.closePath();
      ctx.fill();
      tex.refresh();
    }
  }

  // Frosted cryo ice shard particle
  if (!scene.textures.exists('fx_ice')) {
    const tex = scene.textures.createCanvas('fx_ice', 18, 12);
    if (tex) {
      const ctx = tex.getContext();
      ctx.fillStyle = '#b8f7ff';
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(7, 1);
      ctx.lineTo(18, 4);
      ctx.lineTo(10, 11);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#38d2ff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      tex.refresh();
    }
  }
}
