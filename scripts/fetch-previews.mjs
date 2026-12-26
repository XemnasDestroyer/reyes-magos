import fs from 'node:fs/promises';
import path from 'node:path';

const FILE_PATH = 'regalos.json';
const IMG_DIR = 'img';

const raw = await fs.readFile(FILE_PATH, 'utf8');
const gifts = JSON.parse(raw);

function extractMeta(html, keys) {
  for (const key of keys) {
    const regex = new RegExp(
      `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
      'i'
    );
    const match = html.match(regex);
    if (match) return (match[1] || match[2] || '').trim();
  }
  return '';
}

function decodeHtml(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function extensionFromContentType(ct = '') {
  if (ct.includes('png')) return '.png';
  if (ct.includes('webp')) return '.webp';
  if (ct.includes('avif')) return '.avif';
  return '.jpg';
}

async function fetchDirectMeta(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'es-ES,es;q=0.9',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;
  const html = await res.text();
  const ogImage = extractMeta(html, ['og:image', 'og:image:secure_url', 'twitter:image']);
  const ogTitle = extractMeta(html, ['og:title', 'twitter:title']);
  return {
    image: ogImage ? new URL(decodeHtml(ogImage), url).href : '',
    title: ogTitle ? decodeHtml(ogTitle) : '',
  };
}

async function fetchMicrolinkMeta(url) {
  const res = await fetch(`https://api.microlink.io?url=${encodeURIComponent(url)}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;
  const json = await res.json();
  if (json.status !== 'success' || !json.data) return null;
  return {
    image: json.data.image?.url || '',
    title: json.data.title || '',
  };
}

async function downloadImageLocal(imageUrl, baseId) {
  const res = await fetch(imageUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get('content-type') || '';
  if (!ct.startsWith('image/')) throw new Error(`No es imagen (${ct})`);

  await fs.mkdir(IMG_DIR, { recursive: true });
  const ext = extensionFromContentType(ct);
  const safeId = String(baseId || 'regalo').replace(/[^a-zA-Z0-9_-]/g, '-');
  const fileName = `${safeId}${ext}`;
  const fullPath = path.join(IMG_DIR, fileName);

  const buffer = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(fullPath, buffer);
  return `./${IMG_DIR}/${fileName}`;
}

for (const gift of gifts) {
  if (!gift.url || (gift.imagen && gift.imagen.trim() !== '')) continue;

  let meta = null;
  try {
    meta = await fetchDirectMeta(gift.url);
  } catch {}

  if (!meta?.image) {
    try {
      const fallback = await fetchMicrolinkMeta(gift.url);
      meta = {
        image: fallback?.image || meta?.image || '',
        title: meta?.title || fallback?.title || '',
      };
    } catch {}
  }

  if (!gift.titulo && meta?.title) {
    gift.titulo = meta.title;
  }

  if (meta?.image) {
    try {
      gift.imagen = await downloadImageLocal(meta.image, gift.id);
    } catch {
      gift.imagen = meta.image;
    }
  } else {
    console.warn(`Sin imagen automática para: ${gift.url}`);
  }
}

await fs.writeFile(FILE_PATH, JSON.stringify(gifts, null, 2) + '\n', 'utf8');
