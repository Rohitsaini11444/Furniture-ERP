/**
 * Safe client-side image compression for mobile uploads (including OEM Android
 * browsers where <canvas>.drawImage or GPU-backed toBlob('image/jpeg') can
 * produce solid black images).
 *
 * - Compact files (<= 450 KB) bypass canvas completely.
 * - Uses img.decode() and willReadFrequently:true (CPU raster buffer).
 * - Samples the drawn canvas BEFORE filling white; if empty/transparent or
 *   solid black, discards it and returns the original file untouched so the
 *   backend Pillow pipeline processes it safely.
 */
export async function compressImageFile(file, maxDim = 1500, quality = 0.85, outputName = null) {
  if (!file || typeof file !== 'object') return file;

  if (file.size > 0 && file.size <= 450 * 1024 && /^image\/(jpe?g|png|webp)$/i.test(file.type || '')) {
    return file;
  }

  if (file.type && /^image\/(heic|heif)$/i.test(file.type)) {
    return file;
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      resolve(result);
    };

    const timer = setTimeout(() => finish(file), 8000);

    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          try {
            await img.decode();
          } catch {
            // Some WebViews reject decode() even when pixels are readable; verify below.
          }
        }

        let { width, height } = img;
        if (!width || !height) {
          clearTimeout(timer);
          return finish(file);
        }

        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.max(1, Math.round((height * maxDim) / width));
            width = maxDim;
          } else {
            width = Math.max(1, Math.round((width * maxDim) / height));
            height = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          clearTimeout(timer);
          return finish(file);
        }

        ctx.drawImage(img, 0, 0, width, height);

        if (!canvasHasVisiblePixels(canvas)) {
          clearTimeout(timer);
          return finish(file);
        }

        // Composite white strictly behind any transparent pixels (e.g. PNG/WebP)
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = 'source-over';

        canvas.toBlob(
          (blob) => {
            clearTimeout(timer);
            if (!blob || blob.size < 2048) {
              return finish(file);
            }
            const safeName = outputName || ((file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg');
            const outFile = new File([blob], safeName, { type: 'image/jpeg' });
            if (/^image\/jpe?g$/i.test(file.type || '') && outFile.size >= file.size) {
              return finish(file);
            }
            finish(outFile);
          },
          'image/jpeg',
          quality
        );
      } catch {
        clearTimeout(timer);
        finish(file);
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      finish(file);
    };

    img.src = objectUrl;
  });
}

function canvasHasVisiblePixels(sourceCanvas) {
  try {
    const probe = document.createElement('canvas');
    probe.width = 16;
    probe.height = 16;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    if (!pctx) return false;
    pctx.drawImage(sourceCanvas, 0, 0, 16, 16);
    const { data } = pctx.getImageData(0, 0, 16, 16);
    let maxAlpha = 0;
    let maxRGB = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > maxAlpha) maxAlpha = data[i + 3];
      if (data[i] > maxRGB) maxRGB = data[i];
      if (data[i + 1] > maxRGB) maxRGB = data[i + 1];
      if (data[i + 2] > maxRGB) maxRGB = data[i + 2];
    }
    return maxAlpha > 0 && maxRGB > 3;
  } catch {
    return false;
  }
}
