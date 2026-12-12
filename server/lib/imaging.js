// Image work with sharp: crop photos to a slide box without stretching, give every photo the
// same corner style, and measure what the refinement agent needs (sharpness, brightness, contrast).
import sharp from 'sharp';

/** Basic facts about an image buffer. */
export async function inspect(buffer) {
  const meta = await sharp(buffer).metadata();
  return { width: meta.width, height: meta.height, format: meta.format };
}

/**
 * Crops a photo to the exact aspect ratio of a box (never stretches), sizes it for a sharp
 * result at 2x, and applies the theme's corner radius. Returns the file and its sharpness ratio.
 */
export async function fitToBox(buffer, box, { radius = 0, scale = 2, position = 'attention', matte = null } = {}) {
  const meta = await sharp(buffer).metadata();
  const targetRatio = box.w / box.h;
  // Largest crop of the source that has the box's aspect ratio.
  let cropW = meta.width;
  let cropH = Math.round(cropW / targetRatio);
  if (cropH > meta.height) {
    cropH = meta.height;
    cropW = Math.round(cropH * targetRatio);
  }
  const outW = Math.min(Math.round(box.w * scale), cropW);
  const outH = Math.round(outW / targetRatio);
  let img = sharp(buffer).rotate().resize(outW, outH, { fit: 'cover', position: sharp.strategy[position] ?? position });
  let format = 'jpeg';
  if (radius > 0) {
    const r = Math.round(radius * (outW / box.w));
    const mask = Buffer.from(`<svg width="${outW}" height="${outH}"><rect x="0" y="0" width="${outW}" height="${outH}" rx="${r}" ry="${r}" fill="#fff"/></svg>`);
    img = img.ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]);
    if (matte) {
      // Fill the cut corners with the slide color and keep a small JPEG; a transparent PNG
      // of a photo is several times larger and looks the same on a plain background.
      img = sharp(await img.png().toBuffer()).flatten({ background: matte });
    } else {
      format = 'png';
    }
  }
  const out = format === 'png' ? await img.png({ compressionLevel: 9 }).toBuffer() : await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  return {
    buffer: out,
    format,
    width: outW,
    height: outH,
    // Source pixels behind each displayed pixel. Below 1.5 the photo looks soft on a large screen.
    sharpness: cropW / box.w,
  };
}

/** Relative luminance of an sRGB triple (0 to 255). */
export function relLum(r, g, b) {
  const f = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function hexToRgb(hex) {
  const v = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
}

/**
 * Worst case contrast of a text color over part of an image, after a scrim of the given color
 * and opacity is laid on top. Region is in the image's display coordinates.
 */
export async function contrastOverImage(buffer, display, region, textHex, scrim = null) {
  const meta = await sharp(buffer).metadata();
  const sx = meta.width / display.w;
  const sy = meta.height / display.h;
  const left = Math.max(0, Math.floor(region.x * sx));
  const top = Math.max(0, Math.floor(region.y * sy));
  const width = Math.max(1, Math.min(meta.width - left, Math.ceil(region.w * sx)));
  const height = Math.max(1, Math.min(meta.height - top, Math.ceil(region.h * sy)));
  const { data, info } = await sharp(buffer)
    .extract({ left, top, width, height })
    .resize(64, 64, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [sr, sg, sb] = scrim ? hexToRgb(scrim.color) : [0, 0, 0];
  const a = scrim ? scrim.opacity : 0;
  const lums = [];
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i] * (1 - a) + sr * a;
    const g = data[i + 1] * (1 - a) + sg * a;
    const b = data[i + 2] * (1 - a) + sb * a;
    lums.push(relLum(r, g, b));
  }
  lums.sort((x, y) => x - y);
  const t = relLum(...hexToRgb(textHex));
  // Check against the 10th and 90th percentile so a few stray pixels do not decide it.
  const low = lums[Math.floor(lums.length * 0.1)];
  const high = lums[Math.floor(lums.length * 0.9)];
  const ratio = (x) => (Math.max(x, t) + 0.05) / (Math.min(x, t) + 0.05);
  return Math.min(ratio(low), ratio(high));
}

/**
 * Numbers the image agent uses to judge a candidate photo:
 * - quiet: how much calm space there is (low edge density) in the left half, where text could sit
 * - detail: overall edge strength, a stand in for sharpness
 * - brightness, saturation and warmth: compared across the deck so all photos share one look
 */
export async function analyze(buffer) {
  const { data, info } = await sharp(buffer).resize(96, 64, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const gray = new Float32Array(W * H);
  let bright = 0;
  let sat = 0;
  let warm = 0;
  for (let i = 0, p = 0; i < data.length; i += info.channels, p += 1) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    gray[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    bright += gray[p];
    sat += mx === 0 ? 0 : (mx - mn) / mx;
    warm += (r - b) / 255;
  }
  const n = W * H;
  const edgeAt = (x, y) => {
    const i = y * W + x;
    return Math.abs(gray[i] - gray[i + 1]) + Math.abs(gray[i] - gray[i + W]);
  };
  let edges = 0;
  let leftEdges = 0;
  let rightEdges = 0;
  for (let y = 0; y < H - 1; y += 1) {
    for (let x = 0; x < W - 1; x += 1) {
      const e = edgeAt(x, y);
      edges += e;
      if (x < W / 2) leftEdges += e;
      else rightEdges += e;
    }
  }
  const half = ((W - 1) * (H - 1)) / 2;
  const quietLeft = 1 - Math.min(1, leftEdges / half / 40);
  const quietRight = 1 - Math.min(1, rightEdges / half / 40);
  return {
    brightness: bright / n / 255,
    saturation: sat / n,
    warmth: warm / n,
    detail: Math.min(1, edges / ((W - 1) * (H - 1)) / 30),
    quiet: Math.max(quietLeft, quietRight),
    quietSide: quietLeft >= quietRight ? 'left' : 'right',
  };
}

/** Gently moves a photo's saturation and brightness toward the deck's shared look. */
export async function harmonize(buffer, target, current) {
  if (!target || !current) return buffer;
  const satFactor = Math.max(0.8, Math.min(1.2, (target.saturation + 0.05) / (current.saturation + 0.05)));
  const brightFactor = Math.max(0.9, Math.min(1.1, (target.brightness + 0.05) / (current.brightness + 0.05)));
  if (Math.abs(satFactor - 1) < 0.04 && Math.abs(brightFactor - 1) < 0.03) return buffer;
  return sharp(buffer).modulate({ saturation: satFactor, brightness: brightFactor }).jpeg({ quality: 90 }).toBuffer();
}
