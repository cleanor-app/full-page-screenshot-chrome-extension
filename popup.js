// The popup only dispatches. All three captures run in the service worker, because closing
// the popup kills its page, and a full-page capture takes seconds.

const SITE = 'https://cleanor.app';

function siteUrl(path, medium) {
  const u = new URL(path, SITE);
  u.searchParams.set('utm_source', 'chrome_extension');
  u.searchParams.set('utm_medium', medium);
  u.searchParams.set('utm_campaign', 'cleanor_screenshot');
  u.searchParams.set('utm_content', chrome.runtime.getManifest().version);
  return u.href;
}

document.getElementById('site').href = siteUrl('/tools', 'popup');

const subfolder = document.getElementById('subfolder');

async function loadPrefs() {
  const o = await chrome.storage.local.get('cleanor.prefs');
  const p = o['cleanor.prefs'] || {};
  subfolder.checked = p.subfolder !== false;
}
loadPrefs();

subfolder.addEventListener('change', async () => {
  const o = await chrome.storage.local.get('cleanor.prefs');
  const p = o['cleanor.prefs'] || {};
  p.subfolder = subfolder.checked;
  await chrome.storage.local.set({ 'cleanor.prefs': p });
});

for (const button of document.querySelectorAll('[data-act]')) {
  button.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    chrome.runtime.sendMessage({
      type: 'cleanor-run',
      action: button.dataset.act,
      tabId: tab.id,
      windowId: tab.windowId,
      pageUrl: tab.url,
    });
    // Close immediately: the region selector needs the popup out of the way, and a full-page
    // capture would otherwise photograph the popup's own shadow over the page.
    window.close();
  });
}
