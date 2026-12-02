/**
 * Auto-trim blank/white borders from an uploaded signature image and fit it cleanly
 * inside a fixed signatory bounding box (default 420x140 PNG) for crisp web & PDF rendering.
 */
function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode signature image.'));
    };
    img.src = url;
  });
}

function isCornerWhite(data, width, height) {
  const corners = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + (width - 1)) * 4,
  ];
  let brightCount = 0;
  for (const idx of corners) {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3];
    if (a < 20 || (r > 235 && g > 235 && b > 235)) brightCount += 1;
  }
  return brightCount >= 3;
}

export async function fitSignatureToBox(file, { width = 420, height = 140, padding = 10 } = {}) {
  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) throw new Error('Invalid image dimensions.');

  // Downscale very large photos first so pixel scan stays instant
  const maxDim = 1200;
  const preScale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const workW = Math.max(1, Math.round(srcW * preScale));
  const workH = Math.max(1, Math.round(srcH * preScale));

  const work = document.createElement('canvas');
  work.width = workW;
  work.height = workH;
  const wCtx = work.getContext('2d', { willReadFrequently: true });
  wCtx.drawImage(img, 0, 0, workW, workH);

  const imgData = wCtx.getImageData(0, 0, workW, workH);
  const { data } = imgData;
  const stripWhiteBg = isCornerWhite(data, workW, workH);

  let minX = workW;
  let minY = workH;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < workH; y += 1) {
    for (let x = 0; x < workW; x += 1) {
      const idx = (y * workW + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      const isBlank = a < 16 || (stripWhiteBg && r > 232 && g > 232 && b > 232);
      if (isBlank) {
        if (stripWhiteBg && r > 232 && g > 232 && b > 232) {
          data[idx + 3] = 0;
        }
        continue;
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  if (stripWhiteBg) {
    wCtx.putImageData(imgData, 0, 0);
  }

  // Fallback to full frame if nothing non-blank detected
  const cropX = maxX >= minX ? minX : 0;
  const cropY = maxY >= minY ? minY : 0;
  const cropW = maxX >= minX ? maxX - minX + 1 : workW;
  const cropH = maxY >= minY ? maxY - minY + 1 : workH;

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const oCtx = out.getContext('2d');
  oCtx.clearRect(0, 0, width, height);

  const innerW = Math.max(1, width - padding * 2);
  const innerH = Math.max(1, height - padding * 2);
  const fitScale = Math.min(innerW / cropW, innerH / cropH);
  const drawW = Math.max(1, Math.round(cropW * fitScale));
  const drawH = Math.max(1, Math.round(cropH * fitScale));
  const dx = Math.round((width - drawW) / 2);
  const dy = Math.round((height - drawH) / 2);

  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';
  oCtx.drawImage(work, cropX, cropY, cropW, cropH, dx, dy, drawW, drawH);

  return out.toDataURL('image/png');
}
