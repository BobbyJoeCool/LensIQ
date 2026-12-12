// Renders the app icon from its 1024 px master (assets/app-icon.png) to the
// PNG sizes iOS and the web manifest need, and writes web/public/favicon.svg.
// Run after replacing the master: node scripts/make-icons.mjs
// Uses Playwright's Chromium (already a dev dependency for E2E tests).
import { chromium } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';

const MASTER = 'assets/app-icon.png';
const FAVICON = 'web/public/favicon.svg';

// [file, size, scale]. Full-bleed squares: iOS and Android round the corners themselves.
const outputs = [
  ['web/public/apple-touch-icon.png', 180, 1],
  ['web/public/icon-192.png', 192, 1],
  ['web/public/icon-512.png', 512, 1],
  ['web/public/icon-maskable-512.png', 512, 0.8], // Android's safe zone
];

// The favicon (also the header logo): the icon as an embedded 128 px PNG with rounded corners.
const faviconSvg = (pngBase64) => {
  const href = `data:image/png;base64,${pngBase64}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 128 128">
  <!-- App icon. Generated from ${MASTER} by scripts/make-icons.mjs; regenerate rather than hand-edit. -->
  <defs><clipPath id="r"><rect width="128" height="128" rx="28"/></clipPath></defs>
  <image width="128" height="128" clip-path="url(#r)" href="${href}" xlink:href="${href}"/>
</svg>
`;
};

// Draws the master at `size`, shrunk by `scale` onto its own corner colour, and returns PNG bytes.
const render = async (page, masterUrl, size, scale) => {
  const dataUrl = await page.evaluate(
    async ({ src, size, scale }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, size, size);
      const [r, g, b] = ctx.getImageData(1, 1, 1, 1).data;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, 0, size, size);
      const inner = Math.round(size * scale);
      const off = Math.round((size - inner) / 2);
      ctx.drawImage(img, off, off, inner, inner);
      return canvas.toDataURL('image/png');
    },
    { src: masterUrl, size, scale },
  );
  return Buffer.from(dataUrl.split(',')[1], 'base64');
};

const masterUrl = `data:image/png;base64,${(await readFile(MASTER)).toString('base64')}`;
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, size, scale] of outputs) {
  await writeFile(file, await render(page, masterUrl, size, scale));
  console.log('wrote', file);
}
await writeFile(FAVICON, faviconSvg((await render(page, masterUrl, 128, 1)).toString('base64')));
console.log('wrote', FAVICON);
await browser.close();
