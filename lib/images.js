// 图片处理:输入图片落盘上传 / 输出图片取回保存
const fs = require('fs');
const path = require('path');

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
};

// 从 OpenAI messages 的 content 数组里收集图片
// 支持形态:{type:'image_url', image_url:{url:'data:image/png;base64,...'}}
//          {type:'image_url', image_url:'https://...'}
//          {type:'input_image', image_url:'...'}
function collectImageParts(messages) {
  const found = [];
  for (const m of messages || []) {
    if (!m || !Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (!part || typeof part !== 'object') continue;
      if (part.type !== 'image_url' && part.type !== 'input_image') continue;
      let url = part.image_url;
      if (url && typeof url === 'object') url = url.url;
      if (url && typeof url === 'string') found.push({ url, role: m.role });
    }
  }
  return found;
}

function safeName(i, ext) {
  return `in-${Date.now()}-${i}${ext}`;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// 把图片(可能是 data URL 或 http 链接)落成本地文件,返回绝对路径数组
async function materializeImages(parts, dir, maxBytes = 10 * 1024 * 1024) {
  if (!parts || !parts.length) return [];
  ensureDir(dir);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const url = parts[i].url;
    try {
      if (url.startsWith('data:')) {
        const m = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
        if (!m) continue;
        const mime = m[1] || 'image/png';
        const isB64 = !!m[2];
        const buf = isB64 ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'binary');
        if (buf.length > maxBytes) continue;
        const file = path.join(dir, safeName(i, MIME_EXT[mime] || '.png'));
        fs.writeFileSync(file, buf);
        out.push(file);
      } else if (/^https?:\/\//i.test(url)) {
        const res = await fetch(url);
        if (!res.ok) continue;
        const ab = await res.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.length > maxBytes) continue;
        const ct = res.headers.get('content-type') || 'image/png';
        const file = path.join(dir, safeName(i, MIME_EXT[ct.split(';')[0]] || '.png'));
        fs.writeFileSync(file, buf);
        out.push(file);
      }
    } catch (_) { /* 单张失败不影响其它 */ }
  }
  return out;
}

// 从最后一条助手回复里取出图片,转成 base64 落盘,返回本地路径数组。
//
// 为什么必须在页面里转 base64:
//   ChatGPT 生成的图是 blob: URL 或 files.oaiusercontent.com 的带签名链接,
//   出了页面就取不到(blob 只在本页面有效,签名链接绑定 session)。
// 策略顺序:data URL 直接用 → 页面内 fetch(带 cookie)→ canvas 兜底。
async function captureGeneratedImages(page, opts = {}) {
  const dir = opts.dir || path.join(__dirname, '..', 'data', 'output');
  const maxBytes = opts.maxBytes || 20 * 1024 * 1024;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(dir, stamp);
  ensureDir(outDir);

  let items = [];
  try {
    items = await page.evaluate(async () => {
      const msgs = document.querySelectorAll('[data-message-author-role="assistant"], [data-assistant-markdown-root]');
      const last = msgs[msgs.length - 1];
      if (!last) return [];
      const results = [];
      const seen = new Set();

      const toDataUrl = async (img) => {
        const src = img.currentSrc || img.src || '';
        if (!src || seen.has(src)) return '';
        seen.add(src);
        if (src.startsWith('data:')) return src;
        try {
          const resp = await fetch(src, { credentials: 'include' });
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size > 1024) {
              return await new Promise((res) => {
                const fr = new FileReader();
                fr.onload = () => res(String(fr.result || ''));
                fr.onerror = () => res('');
                fr.readAsDataURL(blob);
              });
            }
          }
        } catch (_) {}
        // canvas 兜底(blob: 或 CORS 受限时)
        try {
          const w = img.naturalWidth;
          const h = img.naturalHeight;
          if (!w || !h) return '';
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          return c.toDataURL('image/png');
        } catch (_) { return ''; }
      };

      const imgs = Array.from(last.querySelectorAll('img'));
      for (const img of imgs) {
        const w = img.naturalWidth || img.getBoundingClientRect().width || 0;
        const alt = String(img.alt || '');
        // 排除头像、图标、emoji
        if (/avatar|profile|user icon|logo/i.test(alt)) continue;
        if (w && w < 120) continue;
        const d = await toDataUrl(img);
        if (d) results.push({ src: img.currentSrc || img.src, dataUrl: d });
      }
      return results;
    });
  } catch (_) {
    items = [];
  }

  const saved = [];
  for (let i = 0; i < (items || []).length; i++) {
    const d = items[i].dataUrl || '';
    const m = d.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    if (!m) continue;
    try {
      const mime = m[1] || 'image/png';
      const buf = Buffer.from(m[3], 'base64');
      if (!buf.length || buf.length > maxBytes) continue;
      const file = path.join(outDir, `out-${i + 1}${MIME_EXT[mime] || '.png'}`);
      fs.writeFileSync(file, buf);
      saved.push(file);
    } catch (_) {}
  }
  return saved;
}

module.exports = { collectImageParts, materializeImages, captureGeneratedImages, ensureDir };
