import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { pageHTML } from './src/page.mjs';
import { journal, render } from './src/render.js';

const week = {
  title:'Count events', hypothesis:'The count will increase.', method:'Log each event.',
  metrics:[{key:'count', values:[1, 0, null, null, null, null, null]}]
};
const book = journal({
  ...JSON.parse(readFileSync(new URL('./data.json', import.meta.url))),
  site:'https://example.org/project/', measures:{count:{name:'Count', unit:'', summary:'sum'}},
  weeks:{'2026-w01':week, '2026-w02':{...week, observations:'assets/events.json'}}
}, new Date('2026-01-08T12:00Z'));
const records = {week:'2026-w02', sources:[
  {name:'Log', metric:'count', records:[{day:1, time:'09:00', title:'Morning event'}]}
]};

test('all page types embed the entire design and an independent module', () => {
  const withBaseline = {...week, metrics:[{...week.metrics[0], dailyTarget:1, baseline:[week.metrics[0].values]}]};
  const sample = journal({...book.data, weeks:{[records.week]:withBaseline}});
  for (const id of ['', records.week, ...sample.baselinePages.keys()]) {
    const html = pageHTML(sample.data, {id, ...render(sample, id, id === records.week ? records : undefined)});
    const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
    assert.doesNotMatch(script, /^\s*import\b/m);
    execFileSync(process.execPath, ['--input-type=module', '--check'], {input:script});
    const markup = html.replace(script, '');
    assert.doesNotMatch(markup, /<base |rel="stylesheet"|\ssrc="(?!data:)|url\((?!data:)|<use href="(?!#)/);
    assert.ok(markup.includes('url(data:font/woff2;base64,'));
    for (const [, ref] of markup.matchAll(/<use href="#(.*?)"/g))
      assert.ok(markup.includes('<symbol id="' + ref + '"'), ref);
    assert.ok(markup.includes('<div class="chart"'));
  }
});

test('record attachments are embedded once per page and remain addressable by path', () => {
  const path = 'assets/material-symbols.svg';
  const event = {day:1, title:'Example', media:[{type:'image', path}]};
  const source = {week:records.week, sources:[{name:'Images', records:[event, event]}]};
  const html = pageHTML(book.data, {id:source.week, ...render(book, source.week, source)});
  const files = JSON.parse(html.match(/<script type="application\/json" id="media">([^<]+)<\/script>/)[1]);
  assert.equal(html.split('data-media="' + path + '"').length - 1, 2);
  assert.equal(html.split('data:image/svg+xml;base64,').length - 1, 1);
  assert.deepEqual(Buffer.from(files[path].split(',')[1], 'base64'), readFileSync(new URL(path, import.meta.url)));
});

async function openFile(t, id = '') {
  const dir = mkdtempSync(join(tmpdir(), 'offline-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = pathToFileURL(join(dir, 'Renamed copy.html'));
  writeFileSync(file, pageHTML(book.data, {id, ...render(book, id, id ? records : undefined)}));
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true});
  const requests = [];
  page.on('request', request => {
    if (request.url() !== file.href && !request.url().startsWith('data:')) requests.push(request.url());
  });
  t.after(() => assert.deepEqual(requests, []));
  await page.goto(file.href);
  return page;
}

test('a saved week needs no companion files and preserves local record navigation', async t => {
  const page = await openFile(t, records.week);
  assert.ok(await page.locator('#offline').isVisible());
  assert.equal(await page.locator('#offline a').getAttribute('href'), book.latest.url);
  assert.equal(await page.locator('#previous').evaluate(a => a.href), book.data.site + '2026-w01/');
  assert.equal(await page.locator('.day-picker a').first().evaluate(a => a.href), page.url() + '#day-1');
  assert.equal(await page.locator('.result').textContent(), '1');
  assert.equal(await page.locator('[download]:visible, [data-scroll="download"]:visible').count(), 0);
  assert.ok(await page.locator('#fork .symbol').evaluate(svg => svg.getBBox().width > 0));
  if (existsSync(new URL('./assets/avatar.png', import.meta.url)))
    assert.ok(await page.locator('.identity img').evaluate(img => img.naturalWidth > 0));
  assert.ok(await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(font => font.family.includes('Google Sans Flex') && font.status === 'loaded');
  }));
  await page.locator('#highlights button').click();
  assert.match(await page.locator('dialog[open]').innerText(), /Morning event/);

  // A browser saving the current DOM may retain the open dialog.
  writeFileSync(new URL(page.url()), await page.content());
  await page.reload();
  assert.equal(await page.locator('dialog[open]').count(), 0);
});

test('offline archive search still matches links to the original site', async t => {
  const page = await openFile(t);
  await page.locator('input[type="search"]').fill(book.latest.url);
  const links = page.locator('.archive-row:visible a');
  assert.equal(await links.count(), 1);
  assert.equal(await links.evaluate(a => a.href), book.latest.url);
});
