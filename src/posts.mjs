import { chromium } from 'playwright-core';
import { stylesheet } from './page.mjs';
import { readFileSync } from 'node:fs';

// Use the article's own markup, font and chart styles, without loading the live dashboard.
export async function makePosts(pages, host) {
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}, colorScheme: 'light'});
    await page.setContent(`<!doctype html><style>
      ${stylesheet}
      ${readFileSync('src/posts.css', 'utf8')}
      #week-label::before { content: ${JSON.stringify(host + ' ')}; color: var(--ink) }
    </style><div class="sheet"></div>`);
    for (const {post, image} of pages) {
      await page.evaluate(async html => {
        const sheet = document.body.firstElementChild;
        sheet.innerHTML = html;
        await document.fonts.ready;
        // Fit longer titles and extra rows of metrics without clipping the image.
        for (let scale = 1; scale > 0.05; scale *= 0.96) {
          sheet.style.zoom = scale;
          if (document.body.scrollHeight <= innerHeight && document.body.scrollWidth <= innerWidth) return;
        }
        throw Error('Too much content for one post image');
      }, post);
      await page.screenshot({path: 'dist/' + image});
    }
  } finally {
    await browser.close();
  }
}
