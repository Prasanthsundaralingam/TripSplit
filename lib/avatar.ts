/**
 * Client-side profile picture compressor & built-in travel avatar presets.
 * Crops and compresses any camera/gallery image into a crisp 128x128 WebP/JPEG
 * data URL (< 30 KB) so avatars work instantly across devices without external
 * storage bucket setup.
 */

function makeSvgPreset(bg: string, emoji: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="64" fill="${bg}"/><text x="64" y="82" font-size="60" text-anchor="middle">${emoji}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const AVATAR_PRESETS: readonly { label: string; url: string }[] = [
  { label: 'Explorer', url: makeSvgPreset('#4F46E5', '🎒') },
  { label: 'Mountains', url: makeSvgPreset('#0D9488', '🏔️') },
  { label: 'Beach', url: makeSvgPreset('#0284C7', '🏖️') },
  { label: 'Roadtrip', url: makeSvgPreset('#EA580C', '🛵') },
  { label: 'Foodie', url: makeSvgPreset('#DB2777', '🍜') },
  { label: 'Shutterbug', url: makeSvgPreset('#7C3AED', '📸') },
];

export async function compressImageToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (PNG, JPG, WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Image is larger than 15 MB. Please choose a smaller photo.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode that image file.'));
      el.src = objectUrl;
    });

    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable in this browser.');

    // Center-crop square
    const minSide = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const sx = ((img.naturalWidth || img.width) - minSide) / 2;
    const sy = ((img.naturalHeight || img.height) - minSide) / 2;

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

    let dataUrl = canvas.toDataURL('image/webp', 0.82);
    if (!dataUrl.startsWith('data:image/webp') || dataUrl.length > 42_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    }
    if (dataUrl.length > 44_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
