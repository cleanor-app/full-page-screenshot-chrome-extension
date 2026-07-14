# Store listing: Full Page Screenshot & Screen Capture

The API cannot write any of this. It is pasted into the dashboard by hand, once.

Target queries (Keyword Planner, extension-intent, 2026-07-14): the screenshot cluster is
**88,450 searches a month across 85 keywords**. The ones worth naming for: "full page
screenshot chrome", "screenshot entire webpage chrome", "chrome screenshot capture", "chrome
add on screen capture", "capture chrome screenshot".

---

## Name (45 char limit)

```
Full Page Screenshot & Screen Capture
```

## Short description (132 char limit)

```
Capture a full page, the visible area, or a region. Saved on your device, nothing is uploaded. No account, no watermark.
```

## Category

`Workflow & Planning` (screenshot tools sit here, not under Photos)

## Detailed description

```
Take a screenshot of an entire web page, not just the part you can see.

Three ways to capture:

• Full page. Scrolls the page and stitches every viewport into one image. It re-measures on every step, so lazy-loading and infinite-scroll pages are handled, and it hides sticky headers so they do not repeat down the middle of your screenshot.
• Visible area. What is on screen right now, in one click.
• Select region. Drag a box around anything on the page. Esc cancels.

Right-click any page, or use the toolbar button, or press Alt+Shift+S for a full-page capture.

PRIVATE BY DEFAULT

Your screenshots are created on your device and saved straight to your downloads. Nothing is uploaded, there is no server, and there is no account.

The extension asks for no access to the websites you visit. It can only see a page at the moment you tell it to capture that page, and not one second before. Check the permissions: there is no "read your data on all websites" in this listing, because it does not need it.

NO CATCHES

Free. No watermark on your screenshots. No sign-up. No trial that expires. No upsell inside the extension.

WHAT YOU GET

• Full-page captures up to very long pages, saved as a single image
• Sticky and fixed headers hidden automatically so they appear once, not on every slice
• Region select with a live selection box
• Files named for the site and the moment they were taken, so a folder of screenshots is still readable a month later
• Small captures saved as PNG (lossless); very large full-page captures saved as JPEG, because a many-megapixel PNG is a 20 MB file that takes forever to write

Made by Cleanor Labs, which also makes a browser toolkit of 650+ image, PDF, video and text tools at cleanor.app, all of which run on your device too.
```

## Justification for the permissions (the review team reads this)

- `activeTab`: capture the page the user explicitly invoked the extension on.
- `scripting`: inject the scroll-and-measure and region-select code into that page.
- `downloads`: save the finished image.
- `contextMenus`: the right-click entry points.
- `storage`: remember one preference (save into a Cleanor subfolder or not).
- **No host permissions.** State this plainly: the extension never asks for access to all sites.

## Single purpose (required field)

```
Capture screenshots of the current web page: the full page, the visible area, or a user-selected region, and save them to the user's device.
