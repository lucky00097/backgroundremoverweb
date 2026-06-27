const fileInput = document.querySelector("#fileInput");
const dropZone = document.querySelector("#dropZone");
const canvasWrap = document.querySelector("#canvasWrap");
const canvas = document.querySelector("#previewCanvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });
const toleranceSlider = document.querySelector("#toleranceSlider");
const softnessSlider = document.querySelector("#softnessSlider");
const toleranceValue = document.querySelector("#toleranceValue");
const softnessValue = document.querySelector("#softnessValue");
const removeBgBtn = document.querySelector("#removeBgBtn");
const restoreBtn = document.querySelector("#restoreBtn");
const downloadBtn = document.querySelector("#downloadBtn");
const resetBtn = document.querySelector("#resetBtn");
const statusPill = document.querySelector("#statusPill");

let sourceImage = null;
let originalPixels = null;
let hasImage = false;

const setStatus = (message) => {
  statusPill.textContent = message;
};

const setControlsEnabled = (enabled) => {
  removeBgBtn.disabled = !enabled;
  restoreBtn.disabled = !enabled;
  downloadBtn.disabled = !enabled;
  resetBtn.disabled = !enabled;
};

setControlsEnabled(false);

const updateSliderLabels = () => {
  toleranceValue.textContent = toleranceSlider.value;
  softnessValue.textContent = softnessSlider.value;
};

const fitCanvasToImage = (image) => {
  const maxSide = 1800;
  const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.round(image.naturalWidth * ratio);
  canvas.height = Math.round(image.naturalHeight * ratio);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  originalPixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
};

const loadFile = (file) => {
  if (!file || !file.type.startsWith("image/")) {
    setStatus("Choose an image file");
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const image = new Image();
    image.onload = () => {
      sourceImage = image;
      fitCanvasToImage(image);
      hasImage = true;
      dropZone.classList.add("hidden");
      canvasWrap.classList.remove("hidden");
      setControlsEnabled(true);
      setStatus(`${canvas.width} x ${canvas.height}`);
    };
    image.src = reader.result;
  };
  reader.readAsDataURL(file);
};

const getCornerAverage = (data, width, height) => {
  const sample = Math.max(8, Math.floor(Math.min(width, height) * 0.045));
  const points = [
    [0, 0],
    [width - sample, 0],
    [0, height - sample],
    [width - sample, height - sample],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;

  points.forEach(([startX, startY]) => {
    for (let y = startY; y < startY + sample; y += 1) {
      for (let x = startX; x < startX + sample; x += 1) {
        const index = (y * width + x) * 4;
        r += data[index];
        g += data[index + 1];
        b += data[index + 2];
        count += 1;
      }
    }
  });

  return [r / count, g / count, b / count];
};

const colorDistance = (data, index, target) => {
  const red = data[index] - target[0];
  const green = data[index + 1] - target[1];
  const blue = data[index + 2] - target[2];
  return Math.sqrt(red * red + green * green + blue * blue);
};

const protectLikelyForeground = (data, width, height, background, tolerance) => {
  const pixelCount = width * height;
  const protectedPixels = new Uint8Array(pixelCount);
  const centerLeft = width * 0.12;
  const centerRight = width * 0.88;
  const centerTop = height * 0.1;
  const centerBottom = height * 0.92;
  const foregroundThreshold = Math.max(tolerance * 1.45, tolerance + 24);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < centerLeft || x > centerRight || y < centerTop || y > centerBottom) continue;

      const pixelIndex = y * width + x;
      const dataIndex = pixelIndex * 4;
      const alpha = data[dataIndex + 3];
      if (alpha === 0) continue;

      if (colorDistance(data, dataIndex, background) >= foregroundThreshold) {
        protectedPixels[pixelIndex] = 1;
      }
    }
  }

  return expandMask(protectedPixels, width, height, Math.min(14, Math.max(4, Math.round(Math.min(width, height) * 0.012))));
};

const expandMask = (mask, width, height, radius) => {
  const horizontal = new Uint8Array(mask.length);
  const expanded = new Uint8Array(mask.length);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixelIndex = y * width + x;
      if (!mask[pixelIndex]) continue;

      const minX = Math.max(0, x - radius);
      const maxX = Math.min(width - 1, x + radius);

      for (let xx = minX; xx <= maxX; xx += 1) {
        horizontal[y * width + xx] = 1;
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixelIndex = y * width + x;
      if (!horizontal[pixelIndex]) continue;

      const minY = Math.max(0, y - radius);
      const maxY = Math.min(height - 1, y + radius);

      for (let yy = minY; yy <= maxY; yy += 1) {
        expanded[yy * width + x] = 1;
      }
    }
  }

  return expanded;
};

const buildBackgroundMask = (data, width, height, background, tolerance, protectedPixels) => {
  const pixelCount = width * height;
  const mask = new Uint8Array(pixelCount);
  const queued = new Uint8Array(pixelCount);
  const queue = [];
  let cursor = 0;

  const canRemove = (pixelIndex) => {
    if (protectedPixels[pixelIndex]) return false;

    const dataIndex = pixelIndex * 4;
    return data[dataIndex + 3] > 0 && colorDistance(data, dataIndex, background) <= tolerance;
  };

  const enqueue = (pixelIndex) => {
    if (queued[pixelIndex] || !canRemove(pixelIndex)) return;
    queued[pixelIndex] = 1;
    queue.push(pixelIndex);
  };

  for (let x = 0; x < width; x += 1) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }

  for (let y = 0; y < height; y += 1) {
    enqueue(y * width);
    enqueue(y * width + width - 1);
  }

  while (cursor < queue.length) {
    const pixelIndex = queue[cursor];
    cursor += 1;
    mask[pixelIndex] = 1;

    const x = pixelIndex % width;
    const y = Math.floor(pixelIndex / width);
    if (x > 0) enqueue(pixelIndex - 1);
    if (x < width - 1) enqueue(pixelIndex + 1);
    if (y > 0) enqueue(pixelIndex - width);
    if (y < height - 1) enqueue(pixelIndex + width);
  }

  return mask;
};

const countMaskPixels = (mask) => {
  let total = 0;
  for (let index = 0; index < mask.length; index += 1) {
    total += mask[index];
  }
  return total;
};

const softenMaskEdges = (data, width, height, mask, softness) => {
  if (softness === 0) return;

  const radius = Math.max(1, Math.ceil(softness / 3));
  const featherAlpha = Math.max(80, 255 - softness * 16);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixelIndex = y * width + x;
      if (mask[pixelIndex]) continue;

      let touchesBackground = false;
      for (let offsetY = -radius; offsetY <= radius && !touchesBackground; offsetY += 1) {
        const sampleY = y + offsetY;
        if (sampleY < 0 || sampleY >= height) continue;

        for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
          const sampleX = x + offsetX;
          if (sampleX < 0 || sampleX >= width) continue;
          if (mask[sampleY * width + sampleX]) {
            touchesBackground = true;
            break;
          }
        }
      }

      if (touchesBackground) {
        const dataIndex = pixelIndex * 4;
        data[dataIndex + 3] = Math.min(data[dataIndex + 3], featherAlpha);
      }
    }
  }
};

const removeBackground = () => {
  if (!hasImage || !originalPixels) return;

  setStatus("Removing...");
  const width = originalPixels.width;
  const height = originalPixels.height;
  const background = getCornerAverage(originalPixels.data, width, height);
  const selectedTolerance = Number(toleranceSlider.value) * 1.9;
  const softness = Number(softnessSlider.value);
  const toleranceAttempts = [selectedTolerance, selectedTolerance * 0.7, selectedTolerance * 0.45];
  let bestResult = null;

  for (const tolerance of toleranceAttempts) {
    const imageData = new ImageData(
      new Uint8ClampedArray(originalPixels.data),
      width,
      height
    );
    const protectedPixels = protectLikelyForeground(imageData.data, width, height, background, tolerance);
    const protectedCount = countMaskPixels(protectedPixels);
    const backgroundMask = buildBackgroundMask(imageData.data, width, height, background, tolerance, protectedPixels);
    const removedPixels = countMaskPixels(backgroundMask);
    const removedRatio = removedPixels / backgroundMask.length;

    bestResult = { backgroundMask, imageData, protectedCount, removedPixels, removedRatio, tolerance };

    if (removedPixels > 0 && removedRatio < 0.88) {
      break;
    }

    if (protectedCount > backgroundMask.length * 0.03 && removedRatio < 0.96) {
      break;
    }
  }

  if (!bestResult || bestResult.removedPixels === 0) {
    setStatus("Try more tolerance");
    return;
  }

  if (bestResult.removedRatio > 0.97 && bestResult.protectedCount < bestResult.backgroundMask.length * 0.02) {
    restoreOriginal();
    setStatus("Protected image. Lower tolerance");
    return;
  }

  const { data } = bestResult.imageData;
  for (let pixelIndex = 0; pixelIndex < bestResult.backgroundMask.length; pixelIndex += 1) {
    if (bestResult.backgroundMask[pixelIndex]) {
      data[pixelIndex * 4 + 3] = 0;
    }
  }

  softenMaskEdges(data, width, height, bestResult.backgroundMask, softness);
  ctx.putImageData(bestResult.imageData, 0, 0);
  setStatus("Background removed");
};

const restoreOriginal = () => {
  if (!originalPixels) return;
  ctx.putImageData(originalPixels, 0, 0);
  setStatus("Original restored");
};

const downloadUpscaled = () => {
  if (!hasImage) return;
  const scale = Number(document.querySelector("input[name='scale']:checked").value);
  const exportCanvas = document.createElement("canvas");
  const exportCtx = exportCanvas.getContext("2d");
  exportCanvas.width = canvas.width * scale;
  exportCanvas.height = canvas.height * scale;
  exportCtx.imageSmoothingEnabled = true;
  exportCtx.imageSmoothingQuality = "high";
  exportCtx.drawImage(canvas, 0, 0, exportCanvas.width, exportCanvas.height);

  const link = document.createElement("a");
  link.download = `clearlift-${scale}x.png`;
  link.href = exportCanvas.toDataURL("image/png");
  link.click();
  setStatus(`Downloaded ${scale}x PNG`);
};

const resetWorkspace = () => {
  sourceImage = null;
  originalPixels = null;
  hasImage = false;
  fileInput.value = "";
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  canvasWrap.classList.add("hidden");
  dropZone.classList.remove("hidden");
  setControlsEnabled(false);
};

fileInput.addEventListener("change", (event) => loadFile(event.target.files[0]));
removeBgBtn.addEventListener("click", removeBackground);
restoreBtn.addEventListener("click", restoreOriginal);
downloadBtn.addEventListener("click", downloadUpscaled);
resetBtn.addEventListener("click", resetWorkspace);

[toleranceSlider, softnessSlider].forEach((slider) => {
  slider.addEventListener("input", updateSliderLabels);
});

["dragenter", "dragover"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("dragging");
  });
});

["dragleave", "drop"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragging");
  });
});

dropZone.addEventListener("drop", (event) => {
  loadFile(event.dataTransfer.files[0]);
});

updateSliderLabels();
