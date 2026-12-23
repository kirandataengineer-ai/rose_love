import * as THREE from 'three';
import { LANGUAGES, type LanguageEntry } from '../data/languages';

export interface PhraseAtlasEntry {
  index: number;
  language: LanguageEntry;
  /** Normalized UV bounds in the atlas: [u0, v0, u1, v1] (Three.js bottom-left V origin) */
  uvRect: [number, number, number, number];
  /** Physical width / height ratio of the phrase quad */
  aspect: number;
}

export interface TextAtlasResult {
  texture: THREE.CanvasTexture;
  entries: PhraseAtlasEntry[];
  dispose: () => void;
}

// Starts loading every script font. Resolves `ready` after at most `waitMs` (so the scene can start
// quickly) and exposes `all`, which settles once every font has really arrived.
function ensureFontsLoaded(languages: LanguageEntry[], waitMs: number): { ready: Promise<boolean>; all: Promise<void> } {
  if (typeof document === 'undefined' || !('fonts' in document)) return { ready: Promise.resolve(true), all: Promise.resolve() };

  const loadPromises: Promise<unknown>[] = [];
  const seen = new Set<string>();

  for (const lang of languages) {
    const primary = lang.fontFamily.split(',')[0].trim();
    const key = `${primary}|${lang.phrase.slice(0, 4)}`;
    if (!seen.has(key)) {
      seen.add(key);
      loadPromises.push(
        document.fonts.load(`500 48px ${primary}`, lang.phrase).catch(() => undefined)
      );
    }
  }

  // Also load UI fonts
  loadPromises.push(
    document.fonts.load('italic 400 32px "Cormorant Garamond"', 'Love has no language').catch(() => undefined),
    document.fonts.load('400 16px "JetBrains Mono"', '0123456789 bud stem bloom quote').catch(() => undefined)
  );

  const all = Promise.allSettled(loadPromises).then(() => document.fonts.ready).then(() => undefined);
  const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), waitMs));
  return { ready: Promise.race([all.then(() => true), timeout]), all };
}

export async function createLanguageTextAtlas(
  renderer: THREE.WebGLRenderer,
  fontWaitMs = 1200,
  maxAtlasSize = 4096
): Promise<TextAtlasResult> {
  // Wait briefly for fonts; anything still missing is drawn with a fallback and redrawn once it lands.
  const fonts = ensureFontsLoaded(LANGUAGES, fontWaitMs);
  const allFontsLoaded = await fonts.ready;

  const maxTex = renderer.capabilities.maxTextureSize || 4096;
  const atlasSize = Math.min(4096, maxAtlasSize, maxTex);
  const scale = atlasSize / 4096;

  const canvas = document.createElement('canvas');
  canvas.width = atlasSize;
  canvas.height = atlasSize;

  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) {
    throw new Error('Could not initialize 2D context for language atlas');
  }

  ctx.clearRect(0, 0, atlasSize, atlasSize);

  const fontSize = Math.round(78 * scale);
  const padX = Math.round(22 * scale);
  const padY = Math.round(26 * scale);
  const cellGap = Math.round(16 * scale);
  const rowHeight = Math.round(142 * scale);

  // First pass: measure all phrases cleanly with generous ascender/descender padding
  interface MeasuredItem {
    index: number;
    lang: LanguageEntry;
    drawWidth: number;
    cellWidth: number;
    cellHeight: number;
  }

  const measured: MeasuredItem[] = [];
  for (let i = 0; i < LANGUAGES.length; i++) {
    const lang = LANGUAGES[i];
    ctx.font = `500 ${fontSize}px ${lang.fontFamily}`;
    const metrics = ctx.measureText(lang.phrase);
    const leftB = metrics.actualBoundingBoxLeft ?? 0;
    const rightB = metrics.actualBoundingBoxRight ?? metrics.width;
    const textWidth = Math.max(metrics.width, leftB + rightB);

    // small slack: a late-arriving font can be a little wider than the fallback it replaces
    const cellWidth = Math.ceil(textWidth * (allFontsLoaded ? 1.0 : 1.08) + padX * 2);
    const cellHeight = rowHeight;
    measured.push({
      index: i,
      lang,
      drawWidth: textWidth,
      cellWidth,
      cellHeight,
    });
  }

  // Shelf packing into atlasSize x atlasSize
  let cursorX = cellGap;
  let cursorY = cellGap;
  const entries: PhraseAtlasEntry[] = [];
  const cells: Array<{ lang: LanguageEntry; x0: number; y0: number; w: number; h: number }> = [];
  const drawCell = (c: { lang: LanguageEntry; x0: number; y0: number; w: number; h: number }) => {
    ctx.save();
    ctx.font = `500 ${fontSize}px ${c.lang.fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.direction = c.lang.rtl ? 'rtl' : 'ltr';
    ctx.fillStyle = '#ffffff';
    // maxWidth keeps a wider late font inside its cell instead of spilling into neighbours
    ctx.fillText(c.lang.phrase, c.x0 + c.w * 0.5, c.y0 + c.h * 0.52, c.w - padX * 1.0);
    ctx.restore();
  };

  for (const item of measured) {
    if (cursorX + item.cellWidth + cellGap > atlasSize) {
      cursorX = cellGap;
      cursorY += rowHeight + cellGap;
    }

    if (cursorY + item.cellHeight + cellGap > atlasSize) {
      console.warn('Language atlas overflow at item', item.index);
      break;
    }

    const x0 = cursorX;
    const y0 = cursorY;
    const w = item.cellWidth;
    const h = item.cellHeight;

    const cell = { lang: item.lang, x0, y0, w, h };
    cells.push(cell);
    drawCell(cell);

    // UV conversion: canvas y=0 is top, Three.js CanvasTexture (flipY=true) has v=1 at top
    // Trim outer half of padding so quad tightly hugs the text while keeping anti-aliased edge
    const insetX = padX * 0.45;
    const insetY = padY * 0.35;
    const u0 = (x0 + insetX) / atlasSize;
    const u1 = (x0 + w - insetX) / atlasSize;
    const vTop = 1.0 - (y0 + insetY) / atlasSize;
    const vBottom = 1.0 - (y0 + h - insetY) / atlasSize;

    const effectiveW = w - insetX * 2;
    const effectiveH = h - insetY * 2;
    const aspect = Math.max(0.8, effectiveW / effectiveH);

    entries.push({
      index: item.index,
      language: item.lang,
      uvRect: [u0, vBottom, u1, vTop],
      aspect,
    });

    cursorX += w + cellGap;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = true;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  if (!allFontsLoaded) {
    // one background redraw with the real fonts (same layout, so no geometry changes)
    fonts.all.then(() => {
      ctx.clearRect(0, 0, atlasSize, atlasSize);
      for (const c of cells) drawCell(c);
      texture.needsUpdate = true;
    });
  }

  return {
    texture,
    entries,
    dispose: () => {
      texture.dispose();
    },
  };
}
