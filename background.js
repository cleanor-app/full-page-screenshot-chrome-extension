// Service worker. Three captures, nothing else:
//   visible area  → captureVisibleTab, straight to a PNG
//   full page     → scroll and stitch, re-measuring each step so lazy/infinite pages work
//   region        → drag a box, crop the visible capture to it
//
// Extracted from the Cleanor image extension, where these lived buried under a name nobody
// searches for. No debugger permission and no host permissions: everything runs on
// activeTab + scripting + captureVisibleTab, so the extension can see a page only after you
// click it. That is the whole trust story, do not add <all_urls> to save a line of code.

const CAP_VISIBLE = 'cleanor-cap-visible';
const CAP_FULL = 'cleanor-cap-full';
const CAP_REGION = 'cleanor-cap-region';

const SITE = 'https://cleanor.app';

// Without the campaign tags the extension-referred visits land in GA as "direct", and the
// extension looks like it sends no traffic at all. That is the number this whole portfolio
// is judged on, so it is not optional.
function siteUrl(path, medium) {
  const u = new URL(path, SITE);
  u.searchParams.set('utm_source', 'chrome_extension');
  u.searchParams.set('utm_medium', medium);
  u.searchParams.set('utm_campaign', 'cleanor_screenshot');
  u.searchParams.set('utm_content', chrome.runtime.getManifest().version);
  return u.href;
}

function buildMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: CAP_FULL, title: 'Screenshot: full page', contexts: ['page'] });
    chrome.contextMenus.create({ id: CAP_VISIBLE, title: 'Screenshot: visible area', contexts: ['page'] });
    chrome.contextMenus.create({ id: CAP_REGION, title: 'Screenshot: select region', contexts: ['page'] });
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  buildMenu();
  // Only on a fresh install. Re-opening this on every auto-update would be spam.
  if (details.reason === 'install') {
    chrome.tabs.create({ url: siteUrl('/chrome/full-page-screenshot', 'onboarding') });
  }
});
chrome.runtime.onStartup.addListener(buildMenu);
// Where an uninstall goes: a one-question survey, not the support page. `ext` is how we know
// which extension was removed (one survey serves the whole portfolio) and `v` is the version
// they had, which is the difference between "it is broken" and "it was broken, in 1.0.0".
chrome.runtime.setUninstallURL(
  siteUrl(
    `/uninstall?ext=full-page-screenshot&v=${chrome.runtime.getManifest().version}`,
    'uninstall',
  ),
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (tabId, func, args) =>
  chrome.scripting.executeScript(args ? { target: { tabId }, func, args } : { target: { tabId }, func });

// ---- injected page functions (run in the tab, must be self-contained) --------

function prepareFullPage() {
  const de = document.documentElement;
  const prev = { x: window.scrollX, y: window.scrollY };
  // Force instant scrolling: CSS `scroll-behavior: smooth` animates, which makes the scroll
  // position read stale and the stitch come out misaligned.
  const style = document.createElement('style');
  style.setAttribute('data-cleanor', '');
  style.textContent = '*{scroll-behavior:auto !important}';
  de.appendChild(style);
  // Find what actually scrolls: the document, or (for SPA layouts like LinkedIn) the tallest
  // inner overflow:scroll element that fills most of the viewport.
  let scroller = 'window';
  const docEl = document.scrollingElement || de;
  if (docEl.scrollHeight <= docEl.clientHeight + 4) {
    let best = null;
    let bestH = 0;
    document.querySelectorAll('*').forEach((el) => {
      const s = getComputedStyle(el);
      if (
        /(auto|scroll)/.test(s.overflowY) &&
        el.scrollHeight > el.clientHeight + 50 &&
        el.clientHeight > window.innerHeight * 0.4
      ) {
        if (el.scrollHeight > bestH) {
          bestH = el.scrollHeight;
          best = el;
        }
      }
    });
    if (best) scroller = best;
  }
  window.__cleanorScroller = scroller;
  window.__cleanorHidden = [];
  window.__cleanorRestore = () => {
    (window.__cleanorHidden || []).forEach(([el, v]) => {
      try {
        el.style.visibility = v;
      } catch {}
    });
    style.remove();
    if (scroller !== 'window') {
      try {
        scroller.scrollTop = 0;
      } catch {}
    }
    window.scrollTo(prev.x, prev.y);
  };
  // For an inner scroller, capture only its content band, so a fixed header above it does not
  // repeat on every slice.
  let contentTop = 0;
  let stepH = window.innerHeight;
  if (scroller !== 'window') {
    const r = scroller.getBoundingClientRect();
    contentTop = Math.max(0, Math.round(r.top));
    stepH = Math.round(scroller.clientHeight);
  }
  if (!stepH || stepH < 100) {
    stepH = window.innerHeight;
    contentTop = 0;
  }
  return {
    viewportHeight: window.innerHeight,
    viewportWidth: window.innerWidth,
    dpr: window.devicePixelRatio || 1,
    contentTop,
    stepH,
  };
}

// Hide sticky and fixed bars so they do not repeat down the stitched image. Re-run on every
// step: many sites (LinkedIn) only make the header sticky AFTER the first scroll.
function hideStickyInPage() {
  const hidden = window.__cleanorHidden || (window.__cleanorHidden = []);
  const seen = new Set(hidden.map((h) => h[0]));
  const vh = window.innerHeight;
  document.querySelectorAll('*').forEach((el) => {
    if (seen.has(el)) return;
    const s = getComputedStyle(el);
    if ((s.position === 'fixed' || s.position === 'sticky') && el.offsetHeight > 0 && el.offsetHeight < vh * 0.9) {
      hidden.push([el, el.style.visibility]);
      el.style.visibility = 'hidden';
    }
  });
}

function selectRegionInPage() {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(20,30,60,.12)';
    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;border:2px solid #4576fd;background:rgba(69,118,253,.14);pointer-events:none;display:none;box-shadow:0 0 0 100vmax rgba(20,30,60,.25)';
    ov.appendChild(box);
    document.documentElement.appendChild(ov);
    let sx = 0;
    let sy = 0;
    let drag = false;
    const done = (rect) => {
      ov.remove();
      window.removeEventListener('keydown', onKey, true);
      resolve(rect);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        done(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    ov.addEventListener('mousedown', (e) => {
      drag = true;
      sx = e.clientX;
      sy = e.clientY;
      box.style.display = 'block';
      box.style.left = sx + 'px';
      box.style.top = sy + 'px';
      box.style.width = '0px';
      box.style.height = '0px';
    });
    ov.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const x = Math.min(sx, e.clientX);
      const y = Math.min(sy, e.clientY);
      box.style.left = x + 'px';
      box.style.top = y + 'px';
      box.style.width = Math.abs(e.clientX - sx) + 'px';
      box.style.height = Math.abs(e.clientY - sy) + 'px';
    });
    ov.addEventListener('mouseup', (e) => {
      if (!drag) {
        done(null);
        return;
      }
      drag = false;
      const x = Math.min(sx, e.clientX);
      const y = Math.min(sy, e.clientY);
      const w = Math.abs(e.clientX - sx);
      const h = Math.abs(e.clientY - sy);
      if (w < 5 || h < 5) {
        done(null);
        return;
      }
      done({ x, y, w, h, dpr: window.devicePixelRatio || 1 });
    });
  });
}

function readScrollPos() {
  const s = window.__cleanorScroller;
  if (s && s !== 'window') return { y: Math.round(s.scrollTop), max: Math.round(s.scrollHeight - s.clientHeight) };
  const de = document.scrollingElement || document.documentElement;
  return { y: Math.round(window.scrollY), max: Math.round(de.scrollHeight - window.innerHeight) };
}

function scrollTo1(yy) {
  const s = window.__cleanorScroller;
  if (s && s !== 'window') s.scrollTop = yy;
  else window.scrollTo(0, yy);
}

// ---- helpers ----------------------------------------------------------------

function setBadge(text, working) {
  try {
    chrome.action.setBadgeBackgroundColor({ color: working ? '#f59e0b' : '#4576fd' });
    chrome.action.setBadgeText({ text: String(text) });
  } catch {}
}
function flashBadge(n) {
  try {
    chrome.action.setBadgeBackgroundColor({ color: '#4576fd' });
    chrome.action.setBadgeText({ text: n ? String(n) : '' });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
  } catch {}
}

// A toast, because the badge is too subtle to tell you a 14-slice capture is running. Never
// shown while a viewport is being captured: it would end up in the screenshot.
async function showToast(tabId, text) {
  try {
    await exec(
      tabId,
      (t) => {
        let el = document.getElementById('__cleanor_toast');
        if (!el) {
          el = document.createElement('div');
          el.id = '__cleanor_toast';
          el.style.cssText =
            'position:fixed;top:20px;right:20px;z-index:2147483647;background:#141a2b;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:16px 22px;border-radius:15px;border:1.5px solid #4576fd;box-shadow:0 16px 44px rgba(10,20,60,.5),0 0 0 4px rgba(69,118,253,.12);display:flex;align-items:center;gap:14px;pointer-events:none;';
          const sp = document.createElement('span');
          sp.style.cssText =
            'width:20px;height:20px;border-radius:50%;border:2.5px solid rgba(255,255,255,.22);border-top-color:#7ea0ff;animation:__clspin .7s linear infinite;flex-shrink:0;';
          const st = document.createElement('style');
          st.textContent = '@keyframes __clspin{to{transform:rotate(360deg)}}';
          el.appendChild(st);
          el.appendChild(sp);
          const span = document.createElement('span');
          span.id = '__cleanor_toast_t';
          span.style.cssText = 'font-size:16px;font-weight:650;letter-spacing:.2px;white-space:nowrap;';
          el.appendChild(span);
          document.documentElement.appendChild(el);
        }
        document.getElementById('__cleanor_toast_t').innerHTML =
          '<span style="color:#8fa8ff;font-weight:800">Cleanor</span>&nbsp;·&nbsp;' + String(t).replace(/[<>]/g, '');
      },
      [text],
    );
  } catch {}
}
async function hideToast(tabId) {
  try {
    await exec(tabId, () => {
      const el = document.getElementById('__cleanor_toast');
      if (el) el.remove();
    });
  } catch {}
}

async function getPrefs() {
  try {
    const o = await chrome.storage.local.get('cleanor.prefs');
    return o['cleanor.prefs'] || {};
  } catch {
    return {};
  }
}

function toBase64(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH));
  return btoa(s);
}
async function blobToDataUrl(blob) {
  return 'data:' + blob.type + ';base64,' + toBase64(await blob.arrayBuffer());
}

async function captureTab(windowId) {
  // captureVisibleTab is rate-limited; MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND is a real
  // error you will hit on a long page. Back off and retry rather than losing the slice.
  for (let i = 0; i < 6; i++) {
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    } catch (e) {
      if (/MAX_CAPTURE/i.test(e.message || '')) {
        await sleep(600);
        continue;
      }
      throw e;
    }
  }
  throw new Error('capture failed');
}

// Small shots (visible, region) stay PNG: lossless and small anyway. A full page is often
// many megapixels, and a PNG that size becomes a 10-20 MB blob whose base64 data URL makes
// chrome.downloads hang. JPEG encodes in about 100ms and downloads instantly.
async function canvasToShot(canvas) {
  if (canvas.width * canvas.height > 2_500_000) {
    return { blob: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 }), ext: 'jpg' };
  }
  return { blob: await canvas.convertToBlob({ type: 'image/png' }), ext: 'png' };
}

function hostOf(pageUrl) {
  try {
    return (new URL(pageUrl).hostname.replace(/^www\./, '') || 'page').replace(/[^a-z0-9.-]/gi, '');
  } catch {
    return 'page';
  }
}
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

async function downloadShot(dataUrl, kind, ext, pageUrl) {
  const p = await getPrefs();
  const filename = (p.subfolder !== false ? 'Cleanor/' : '') + `${hostOf(pageUrl)}-${kind}-${stamp()}.${ext}`;
  await chrome.downloads.download({ url: dataUrl, filename, saveAs: false });
  flashBadge(1);
}

// ---- the three captures ------------------------------------------------------

async function captureVisible(tab, pageUrl) {
  const dataUrl = await captureTab(tab.windowId); // already a PNG data URL
  await downloadShot(dataUrl, 'visible', 'png', pageUrl);
}

// Capture the whole scrollable content one viewport at a time, re-measuring every step so
// lazy and infinite pages that grow while you scroll still terminate.
async function captureFullPage(tab, pageUrl) {
  const [{ result: m }] = await exec(tab.id, prepareFullPage);
  const scale = m.dpr;
  const ih = m.viewportHeight;
  const vw = m.viewportWidth;
  const contentTop = m.contentTop || 0;
  const stepH = m.stepH && m.stepH > 100 ? m.stepH : ih;
  const vwDev = Math.round(vw * scale);
  const CAP_DEV = 32000; // device-px height cap: infinite feeds never end on their own
  const MAX_SLICES = 14;

  const slices = [];
  let dyAcc = 0;
  let last = -1;
  try {
    for (let i = 0; i < MAX_SLICES; i++) {
      const [{ result: pos }] = await exec(tab.id, readScrollPos);
      if (i > 0) await exec(tab.id, hideStickyInPage);
      await sleep(180); // let the viewport paint
      const dataUrl = await captureTab(tab.windowId);
      const sy = i === 0 ? 0 : Math.round(contentTop * scale);
      const sh = i === 0 ? Math.round(ih * scale) : Math.round(stepH * scale);
      slices.push({ dataUrl, sy, sh, dy: dyAcc });
      dyAcc += sh;
      setBadge(slices.length, true);
      if (pos.y >= pos.max - 1) break; // reached the bottom
      if (pos.y <= last) break; // could not advance
      if (dyAcc >= CAP_DEV) break; // sane depth limit
      last = pos.y;
      await exec(tab.id, scrollTo1, [pos.y + stepH]);
      await sleep(340); // let lazy content load, and respect the capture rate limit
    }
  } finally {
    await exec(tab.id, () => {
      window.__cleanorRestore && window.__cleanorRestore();
    }).catch(() => {});
  }

  await showToast(tab.id, 'saving screenshot…'); // covers the stitch, encode and download pause
  const totalDev = Math.min(dyAcc, CAP_DEV);
  const canvas = new OffscreenCanvas(vwDev, totalDev);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // opaque background, JPEG has no alpha
  ctx.fillRect(0, 0, vwDev, totalDev);
  for (const s of slices) {
    const bmp = await createImageBitmap(await (await fetch(s.dataUrl)).blob());
    ctx.drawImage(bmp, 0, s.sy, vwDev, s.sh, 0, s.dy, vwDev, s.sh);
    bmp.close?.();
  }
  const { blob, ext } = await canvasToShot(canvas);
  await downloadShot(await blobToDataUrl(blob), 'full-page', ext, pageUrl);
  await hideToast(tab.id);
}

async function captureRegion(tab, pageUrl) {
  const [{ result: rect }] = await exec(tab.id, selectRegionInPage);
  if (!rect) return;
  await sleep(90); // let the overlay clear before capturing, or it lands in the shot
  const shot = await captureTab(tab.windowId);
  const bmp = await createImageBitmap(await (await fetch(shot)).blob());
  const s = rect.dpr;
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(rect.w * s)), Math.max(1, Math.round(rect.h * s)));
  canvas
    .getContext('2d')
    .drawImage(
      bmp,
      Math.round(rect.x * s),
      Math.round(rect.y * s),
      Math.round(rect.w * s),
      Math.round(rect.h * s),
      0,
      0,
      canvas.width,
      canvas.height,
    );
  bmp.close?.();
  const { blob, ext } = await canvasToShot(canvas);
  await downloadShot(await blobToDataUrl(blob), 'region', ext, pageUrl);
}

// ---- dispatch ----------------------------------------------------------------

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  const id = String(info.menuItemId);
  try {
    if (id === CAP_VISIBLE) await captureVisible(tab, info.pageUrl);
    else if (id === CAP_FULL) await captureFullPage(tab, info.pageUrl);
    else if (id === CAP_REGION) await captureRegion(tab, info.pageUrl);
  } catch {}
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'capture-full') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    try {
      await captureFullPage(tab, tab.url);
    } catch {}
  }
});

// The popup buttons run the same three actions on the active tab.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'cleanor-run' || !msg.tabId) return;
  const tab = { id: msg.tabId, windowId: msg.windowId };
  if (msg.action === 'cap-visible') captureVisible(tab, msg.pageUrl);
  else if (msg.action === 'cap-full') captureFullPage(tab, msg.pageUrl);
  else if (msg.action === 'cap-region') captureRegion(tab, msg.pageUrl);
});
