import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { pageHTML } from './src/page.mjs';
import { writeWeekZip } from './src/downloads.mjs';
import { archiveQuery, journal, monday, render, siteName, summarize } from './src/render.js';

const published = JSON.parse(readFileSync(new URL('./data.json', import.meta.url)));
const css = readFileSync(new URL('./src/style.css', import.meta.url), 'utf8');

// Exercise a full seven-day journal independently of the public measurement schedule.
const recordedWeek = '2026-w02';
const fixture = {
  question:'Did the count change?', hypothesis:'The count will increase.', method:'Count each event.',
  metrics:[{key:'count', values:[1, 1, 1, 1, 1, 1, 1]}]
};
const data = {
  ...published, measures:{count:{name:'Count', unit:'', summary:'sum'}},
  weeks:{'2026-w01':fixture, [recordedWeek]:{...fixture, observations:'assets/records.json'}}
};
const log = {week:recordedWeek, sources:[
  {name:'Events', metric:'count', records:data.days.map((_, i) => ({day:i+1, time:'12:00', title:'Event', value:1}))},
  {name:'Durations', records:[
    {day:1, end:'07:12', durationMinutes:440, title:'Sleep'},
    {day:2, end:'07:48', durationMinutes:485, title:'Sleep'},
    {day:2, time:'09:00', end:'11:00', title:'Session',
      media:['image', 'audio', 'video'].map(type => ({type, path:'assets/' + type + '.bin'}))}
  ]}
]};

test('the site follows live device appearance changes without JavaScript', async t => {
  const browser = await chromium.launch({channel: 'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage({colorScheme:'dark', javaScriptEnabled:false});
  await page.setContent('<style>' + css + '</style>');
  const background = () => page.locator('html').evaluate(el => getComputedStyle(el).backgroundColor);
  const dark = await background();
  await page.emulateMedia({colorScheme:'light'});
  assert.notEqual(await background(), dark);
  await page.emulateMedia({colorScheme:'dark'});
  assert.equal(await background(), dark);
});

test('double clicks select article text and leave dashboard labels unselected', async t => {
  const browser = await chromium.launch({channel: 'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const book = journal(data);
  const {article} = render(book, book.latest.id);
  await page.setContent('<style>' + css + '</style>' + article);
  const selectWord = async selector => {
    await page.locator(selector).first().dblclick({position:{x:10, y:12}});
    return page.evaluate(() => getSelection().toString());
  };
  for (const selector of ['#week-label', '.card-title', '#highlights th'])
    assert.equal(await selectWord(selector), '', selector);
  assert.ok(await selectWord('#method'));
});

async function preview(t, week = '') {
  const browser = await chromium.launch({channel: 'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const book = journal(data);
  const html = pageHTML(data, {id:week, ...render(book, week)});
  const path = week ? '/' + week + '/' : '/';
  await page.route('http://preview.test/**', route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === path) return route.fulfill({contentType:'text/html', body:html});
    if (pathname === '/data.json') return route.fulfill({json:data});
    if (pathname === '/' + data.weeks[recordedWeek].observations) return route.fulfill({json:log});
    if (/^\/assets\/\w+\.bin$/.test(pathname)) return route.fulfill({body:'test'});
    return route.abort();
  });
  await page.goto('http://preview.test' + path);
  if (week === recordedWeek) await page.locator('#all-data').waitFor();
  return page;
}

test('analytics loads the existing counters only on the public site', async t => {
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const book = journal(data);
  const html = pageHTML(data, {id:'', ...render(book)});
  const requests = [];
  await page.route('https://orest.me/**', route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({contentType:'text/html', body:html});
    if (pathname === '/data.json') return route.fulfill({json:data});
    return route.abort();
  });
  for (const pattern of ['https://www.googletagmanager.com/**', 'https://mc.yandex.ru/**'])
    await page.route(pattern, route => {
      requests.push(route.request().url());
      return route.fulfill({contentType:'text/javascript', body:''});
    });
  await page.goto('https://orest.me/');
  await page.waitForFunction(() => window.dataLayer?.length >= 2 && window.ym?.a?.length === 1);
  assert.ok(await page.evaluate(() =>
    window.dataLayer.some(args => args[0] === 'config' && args[1] === 'G-BV6213GEFQ')));
  assert.ok(await page.evaluate(() =>
    window.ym.a.some(args => args[0] === 99514998 && args[1] === 'init')));
  assert.ok(requests.some(url => url.includes('googletagmanager.com/gtag/js?id=G-BV6213GEFQ')));
  assert.ok(requests.some(url => url === 'https://mc.yandex.ru/metrika/tag.js'));
});

test('article sections split at blank lines, preserving single breaks and escaping text', () => {
  const week = {...fixture, method:'First step.\nStill here.\n\nSecond <step>.', discussion:'One.\r\n\r\nTwo.'};
  const {article} = render(journal({...data, weeks:{[recordedWeek]:week}}), recordedWeek);
  assert.ok(article.includes('<p id="method">First step.\nStill here.</p><p>Second &lt;step&gt;.</p>'));
  assert.ok(article.includes('<p id="discussion">One.</p><p>Two.</p>'));
});

test('native printing keeps only the article and concise results without a Print button', async t => {
  const page = await preview(t, recordedWeek);
  await page.locator('#share').waitFor();
  assert.equal(await page.getByRole('button', {name:'Print', exact:true, includeHidden:true}).count(), 0);

  await page.emulateMedia({media:'print', colorScheme:'dark'});
  const text = await page.locator('body').innerText();
  for (const value of [recordedWeek, fixture.question, fixture.hypothesis, fixture.method, '7 total', 'Discussion'])
    assert.ok(text.includes(value), value);
  for (const selector of ['header', 'footer', '.study-actions', '.chart', '#highlights', '#all-data', '[download]', '.status'])
    assert.equal(await page.locator(selector + ':visible').count(), 0, selector);

  const week = {...fixture, background:'Why this test?', reviewPlan:'Review on Sunday.', limitations:'One week.',
    metrics:[{key:'count', dailyTarget:1, values:Array(7).fill(null), baseline:[fixture.metrics[0].values]}]};
  const {article} = render(journal({...data, weeks:{[recordedWeek]:week}}), recordedWeek);
  await page.locator('#week').evaluate((el, html) => { el.innerHTML = html; }, article);
  const plan = await page.locator('body').innerText();
  for (const value of [week.background, week.reviewPlan, week.limitations]) assert.ok(plan.includes(value), value);
  assert.doesNotMatch(plan, /Baseline|Results|No readings|Daily goal/);
  await page.emulateMedia({media:'screen'});
  assert.ok(await page.locator('.baseline').isVisible());
  await page.setViewportSize({width:320, height:720});
  const share = await page.locator('#share').boundingBox();
  assert.equal(share.y, (await page.locator('#fork').boundingBox()).y);
  assert.ok(share.x + share.width <= 320);
});

test('Tab offers a shortcut before each weekly table and continues past the skipped records', async t => {
  const page = await preview(t, recordedWeek);
  const press = async (key, selector) => {
    await page.keyboard.press(key);
    const focused = page.locator(selector + ':focus-visible');
    assert.equal(await focused.count(), 1, key + ' → ' + selector);
    assert.equal(await focused.evaluate(el => getComputedStyle(el).opacity), '1');
  };
  await page.locator('.results-heading a').focus();
  assert.deepEqual(await page.locator('.skip').allTextContents(), ['Skip to discussion', 'Skip to download']);
  await press('Tab', 'button.skip[data-scroll="discussion-heading"]');
  await press('Tab', '#highlights .source-grid');
  await press('Shift+Tab', 'button.skip[data-scroll="discussion-heading"]');
  await press('Enter', '#discussion-heading');
  await press('Tab', 'button.skip[data-scroll="download"]');
  await press('Tab', '#all-data .tonal');
  await press('Shift+Tab', 'button.skip[data-scroll="download"]');
  await press('Space', '#observations > a.primary');
  await press('Tab', '.status a');
});

test('week links copy in HTTP previews and only ask for manual copying if both methods fail', async t => {
  const page = await preview(t);
  const button = page.locator('#week [data-copy-url]');
  const url = journal(data).latest.url;
  await button.click();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await page.locator('#copy-status').textContent(), 'Link copied');
  assert.ok(await button.evaluate(el => el === document.activeElement));
  const search = page.locator('input[type="search"]');
  await search.press('ControlOrMeta+v');
  assert.equal(await search.inputValue(), url);

  await page.evaluate(() => { document.execCommand = () => false; });
  await button.click();
  assert.equal(await page.locator('#copy-status').textContent(), '');
  assert.equal(await page.locator('dialog[open] textarea').inputValue(), url);
});

test('recorded zero, missing days and fractional measurements', () => {
  const values = [null, 0, 0.015, null, 0.03, null, null];
  assert.equal(summarize(values, 'sum'), 0.045);
  assert.equal(summarize(values, 'mean'), 0.015);
  assert.equal(summarize([10.01, 10.02], 'mean'), 10.015);
  assert.equal(summarize(values, 'last'), 0.03);
  for (const kind of ['sum','mean','last']) assert.equal(summarize([null], kind), null);
});

test('ISO weeks use the local Monday, including New Year', () => {
  assert.equal(monday('2026-w01'), Date.UTC(2025, 11, 29));
  assert.equal(monday('2026-w53'), Date.UTC(2026, 11, 28));
  assert.throws(() => monday('2025-w53'));
  const book = { ...data, timeZone:'Asia/Tokyo', weeks:{'2025-w52':fixture, '2026-w01':fixture} };
  assert.equal(journal(book, new Date('2025-12-28T14:59Z')).latest.id, '2025-w52');
  assert.equal(journal(book, new Date('2025-12-28T15:00Z')).latest.id, '2026-w01');
});

test('baseline rows always show all seven readings and score the matching daily goals', () => {
  const id = '2026-w51';
  const readings = [1, 0, 1, null, 1, 1, 1];
  for (const dailyTarget of [Array(7).fill(1), [1, 1, 1, 1, 1, 1, 0], [0, 1, 2, 1, 0, 1, 1]]) {
    const metric = {key:'count', dailyTarget, values:Array(7).fill(null), baseline:[readings, readings]};
    const week = {...fixture, background:'Baseline', metrics:[metric]};
    const {article} = render(journal({...data, weeks:{[id]:week}}), id);
    const baseline = article.split('<figure class="baseline">')[1].split('</figure>')[0];
    const rows = [...baseline.matchAll(/<li>(.*?)<\/li>/gs)].map(m => m[1]);
    assert.equal(rows.length, 2);
    assert.match(rows[0], /Nov 30–Dec 6/);
    assert.match(rows[1], /Dec 7–13/);
    for (const row of rows) {
      const marks = [...row.matchAll(/<i class="(\w+)"[^>]*aria-label="(\w+) · /g)];
      assert.deepEqual(marks.map(m => m[2]), data.days);
      const states = readings.map((v, i) =>
        v == null ? 'missing' : dailyTarget[i] > 0 && v >= dailyTarget[i] ? 'met' : 'recorded');
      assert.deepEqual(marks.map(m => m[1]), states);
      const hits = states.filter(s => s === 'met').length;
      assert.ok(row.includes(`<b>${hits}/${dailyTarget.filter(Boolean).length}</b><span>5</span>`));
    }
  }
});

test('baseline rows link directly to the week URL, including across ISO years', () => {
  const id = '2027-w01';
  const values = [1, 0, null, 2, 1, 0, null];
  const week = {...fixture, background:'Baseline',
    metrics:[{key:'count', dailyTarget:1, values, baseline:[values, values]}]};
  const book = journal({...data, weeks:{'2026-w52':fixture, [id]:week}});
  const {article} = render(book, id);
  const baseline = article.split('<figure class="baseline">')[1].split('</figure>')[0];
  assert.doesNotMatch(baseline, /<p>|<button|<template|data-records|aria-haspopup|data-copy-url/);
  assert.match(baseline, /<a href="\.\.\/2026-w52\/">.*class="week-id">2026-w52<.*Dec 21–27.*<\/a>/s);
  assert.match(baseline, /<a href="\.\.\/2026-w53\/">.*class="week-id">2026-w53<.*Dec 28(?:, 2026)?–Jan 3(?:, 2027)?.*<\/a>/s);
  assert.deepEqual([...book.baselinePages.keys()], ['2026-w53']);
  assert.ok(render(book, '2026-w52').article.includes(fixture.hypothesis));
  const page = render(book, '2026-w53');
  assert.equal(page.canonical, data.site + '2026-w53/');
  assert.match(page.article, /No hypothesis was published/);
  assert.equal(page.article.match(/class="day\b/g).length, 7);
  assert.doesNotMatch(render(book).archive, /2026-w53/);
});

test('daily targets score unrounded readings, independently of totals and baseline', () => {
  const id = '2026-w51';
  const metric = {key:'duration', dailyTarget:[21600, 21600, 21600, 21600, 21600, 21600, 0], values:Array(7).fill(null),
    baseline:[[21600, 21600, 21600, 21600, 21600, 21600, null]]};
  const week = {...fixture, background:'Why this test?', reviewPlan:'Review on Saturday.',
    metrics:[metric]};
  const source = {...data, timeZone:'Europe/Moscow', weeks:{[id]:week},
    measures:{duration:{name:'Duration', unit:'s', summary:'sum'}}};
  const upcoming = journal(source, new Date('2026-12-13T20:59:59Z'));
  assert.equal(upcoming.label, 'Upcoming hypothesis');
  assert.equal(journal(source, new Date('2026-12-13T21:00Z')).label, 'This week’s hypothesis');
  const pending = upcoming.latest.metrics[0];
  assert.equal(pending.value, null);
  assert.equal(pending.daysMet, null);
  assert.equal(pending.goalDays, 6);
  const home = render(upcoming);
  const {article, post} = render(upcoming, id);
  assert.match(home.article, /—\/6<\/strong> days/);
  assert.doesNotMatch(home.article + post, /class="baseline"/);
  for (const html of [home.article, article, post]) {
    assert.match(html, /class="chart"/);
    assert.equal(html.match(/class="day unrecorded"/g).length, 7);
    assert.match(html, /Sun · No reading · Goal 0s">Sun <b>—<\/b>/);
    assert.doesNotMatch(html, /\bOff\b|Day off|Excluded|class="off"/);
    assert.doesNotMatch(html, /class="(?:pending|readings|byline)"/);
  }
  assert.match(article, /Dec 7–13.*6\/6.*36h.*No readings recorded yet/s);
  assert.match(article, /Sun<small>Dec 20<\/small><\/th><td class="empty" aria-label="No records">—<\/td>/);
  assert.match(article, /Planned review/);
  assert.doesNotMatch(article, /aria-label="Other weeks"/);

  metric.values = [21601, 21599, 21600, 21600, 21600, 21600, null];
  const scored = journal(source);
  assert.equal(scored.latest.metrics[0].value, 36 * 3600);
  assert.equal(scored.latest.metrics[0].daysMet, 5);
  for (const html of [render(scored).article, render(scored, id).article, render(scored, id).post]) {
    assert.match(html, /5\/6<\/strong> days/);
    assert.match(html, /class="chart".*data-short="5:59">5h 59m 59s/s);
    assert.equal(html.match(/<i><\/i>/g).length, 6);
    assert.match(html, /36h total/);
  }
  metric.values[1] = 21600;
  assert.equal(journal(source).latest.metrics[0].daysMet, 6);
  metric.values = [0, null, null, null, null, null, null];
  assert.equal(journal(source).latest.metrics[0].daysMet, 0);
  metric.values[6] = 21600;
  const sunday = journal(source);
  assert.equal(sunday.latest.metrics[0].value, 21600);
  assert.equal(sunday.latest.metrics[0].daysMet, 0);
  assert.match(render(sunday, id).article, /Sun · 6h · Goal 0s">Sun <b>6h<\/b>/);
  metric.values[6] = 0;
  assert.match(render(journal(source), id).post, /Sun · 0s · Goal 0s">Sun <b>0s<\/b>/);
  metric.baseline[0].pop();
  assert.throws(() => journal(source), /metric/);
  metric.baseline[0].push(null);
  metric.dailyTarget.pop();
  assert.throws(() => journal(source), /metric/);
  metric.dailyTarget.push(null);
  assert.throws(() => journal(source), /metric/);
});

test('bars and unrecorded goals use one proportional scale, even above 100%', () => {
  for (const peak of [103, 200]) {
    const metric = {key:'count', dailyTarget:[100,100,100,75,0,100,100], values:[peak,null,50,null,null,0,100]};
    const book = journal({...data, weeks:{[recordedWeek]:{...fixture, metrics:[metric]}}});
    const {article, post} = render(book, recordedWeek);
    for (const html of [render(book).article, article, post]) {
      const scale = Number(html.match(/--scale:([^"]+)/)[1]);
      const heights = [...html.matchAll(/--v:([^"]+)"[^>]*>[^<]*<b[^>]*>[^<]*<\/b>(<i><\/i>)?/g)]
        .map(([,value,bar]) => bar ? Number(value) * scale : 0);
      const goal = heights[1];
      if (peak === 103) assert.equal(goal, 1);
      assert.deepEqual(heights.map(h => Math.round(h / goal * 100)), [peak,100,50,75,0,0,100]);
    }
  }
});

test('homepage navigation follows the measurements, while article tools stay above the method', () => {
  const book = journal({...data, updatedAt:'2026-12-13T15:00:00Z'});
  const home = render(book).article;
  assert.match(home, /class="prediction".*class="cards".*class="study-actions".*id="details-link".*data-scroll="history"/s);
  const detail = render(book, book.latest.id).article;
  assert.match(detail, /class="study-actions".*id="method".*id="results".*class="cards".*id="observations"/s);
  assert.doesNotMatch(home + detail, /id="source"|Updated /);
});

test('the study title takes precedence over a question in every published heading', () => {
  const title = 'Deferred Optimization';
  const id = '2026-w51';
  const book = journal({...data, weeks:{[id]:{...fixture, title}}});
  const home = render(book);
  const detail = render(book, id);
  for (const html of [home.article, detail.article, detail.post])
    assert.ok(html.includes(`<h1 id="heading">${title}</h1>`));
  assert.ok(home.archive.includes(`<a href="${id}/">${title}</a>`));
  assert.ok(detail.title.startsWith(title));
  assert.ok(detail.article.includes(`"headline":"${title}"`));
  assert.ok(new URL(detail.issue).searchParams.get('body').startsWith(title));
});

test('every public record has a readable article and an archive link', () => {
  const book = journal(published);
  const home = render(book);
  for (const {id, observations, metrics} of book.weeks) {
    assert.ok(home.archive.includes(`href="${id}/"`));
    const records = observations && JSON.parse(readFileSync(new URL(observations, import.meta.url)));
    const {article, post, image} = render(book, id, records);
    assert.equal(image, 'posts/' + id + '.png');
    assert.ok(article.includes(`href="../${image}" download="${id}-summary.png"`));
    assert.equal(post.match(/class="card"/g).length, metrics.length);
    const cards = post.slice(post.indexOf('<div class="cards"'), post.indexOf('<table>'));
    assert.ok(post.includes(id) && article.includes(cards));
    assert.match(post, /<table><thead><tr><th scope="col">Day<\/th>/);
    assert.equal(post.match(/scope="row"/g).length, 7);
    const link = `data-copy-url="${published.site}${id}/"`;
    assert.ok(article.includes(link) && home.archive.includes(link));
    if (id === book.latest.id) assert.ok(home.article.includes(link));
    assert.ok(article.includes('id="method"') && article.includes('id="discussion"'));
    const entries = records?.sources.flatMap(s => s.records) ?? [];
    assert.equal(article.match(/class="observation"/g)?.length ?? 0, entries.length);
    for (const entry of entries) {
      for (const {path} of entry.media ?? []) {
        assert.ok(readFileSync(new URL(path, import.meta.url)).length);
        assert.ok(article.includes(`data-media="${path}"`));
      }
    }
  }
});

test('each ZIP contains only the requested hypothesis, its measures and its referenced files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-data-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  symlinkSync(new URL('./assets', import.meta.url), join(dir, 'assets'), 'dir');
  checkZips(dir, published);

  const scratch = join(dir, 'fixture');
  mkdirSync(join(scratch, 'assets'), {recursive:true});
  writeFileSync(join(scratch, data.weeks[recordedWeek].observations), JSON.stringify(log));
  for (const entry of log.sources.flatMap(s => s.records))
    for (const {path} of entry.media ?? []) writeFileSync(join(scratch, path), path);
  checkZips(scratch, {...data, measures:{...data.measures, unused:{name:'Unused', unit:'', summary:'sum'}}});
});

function checkZips(dir, source) {
  for (const [id, week] of Object.entries(source.weeks)) {
    const records = week.observations && JSON.parse(readFileSync(join(dir, week.observations)));
    writeWeekZip(dir, source, id, records);
    const zip = join(dir, id + '-data.zip');
    const json = id + '-data.json';
    const exported = JSON.parse(execFileSync('unzip', ['-p', zip, json]));
    assert.deepEqual(exported.weeks, {[id]:week});
    assert.deepEqual(Object.keys(exported.measures), week.metrics.map(m => m.key));
    const files = [json];
    if (records) {
      files.push(week.observations);
      for (const entry of records.sources.flatMap(s => s.records))
        files.push(...(entry.media ?? []).map(m => m.path));
    }
    const contents = execFileSync('unzip', ['-Z1', zip], {encoding:'utf8'}).trim().split('\n');
    assert.deepEqual(contents.sort(), [...new Set(files)].sort());
  }
}

test('the layout and rendered controls use symbols available in the local sprite', () => {
  const sprite = readFileSync(new URL('./assets/material-symbols.svg', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('./src/layout.html', import.meta.url), 'utf8');
  const book = journal(published);
  const {article, archive} = render(book);
  const pages = book.weeks.map(({id, observations}) => {
    const records = observations && JSON.parse(readFileSync(new URL(observations, import.meta.url)));
    return render(book, id, records).article;
  });
  const html = [article, archive, ...pages, render(journal(data), recordedWeek, log).article].join('');
  const names = [...layout.matchAll(/{{icon:(\w+)}}/g), ...html.matchAll(/<use href="#icon-([^"]+)"/g)];
  for (const [, name] of names) assert.ok(sprite.includes(`<symbol id="${name}"`), 'Missing symbol ' + name);
  assert.doesNotMatch(layout + html, /<svg(?! class="(?:plot|pyramid|symbol)")/);
});

test('JSON-LD matches the homepage and new weeks, including text that looks like markup', () => {
  const site = 'https://example.org/project/';
  const question = 'Can "</script>" & <tags> stay text?';
  const week = {...fixture, question};
  const book = journal({...data, site, weeks:{...data.weeks, '2027-w01':week}});
  const schema = page => JSON.parse(page.article.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  const home = render(book);
  assert.deepEqual(schema(home), {'@context':'https://schema.org', '@type':'WebSite', name:siteName, url:site});
  const page = render(book, '2027-w01');
  assert.deepEqual(schema(page), {
    '@context':'https://schema.org', '@type':'BlogPosting', url:site + '2027-w01/',
    headline:question, description:page.description, image:site + page.image,
    author:{'@type':'Person', name:data.author}
  });
});

test('the dashboard, article and post group thousands without losing fractional readings', () => {
  const metric = {key:'steps', target:100000, values:[12345, 12456, 12901, 0, null, null, 12345]};
  const book = journal({...data, measures:{steps:{name:'Steps', unit:'steps', summary:'sum'}},
    weeks:{[recordedWeek]:{...fixture, metrics:[metric]}}});
  const {article, post} = render(book, recordedWeek);
  for (const html of [render(book).article, article, post]) {
    for (const label of ['12,345 steps', '50,047 steps', '100,000 steps', '0 steps']) assert.ok(html.includes('>' + label + '<'));
  }
  assert.equal(book.weeks[0].metrics[0].value, 50047);
  metric.values[0] = 1234.56789;
  assert.match(render(journal(book.data)).article, />1,234\.56789 steps</);
});

test('Sunday counts in weekly results and appears in both chart types', () => {
  const metrics = [
    {key:'hours', values:[1, 1, 1, 1, 1, 1, 2]},
    {key:'score', values:[70, 70, 70, 70, 70, 70, 84]}
  ];
  const source = {...data, measures:{
    hours:{name:'Time', unit:'h', summary:'sum'},
    score:{name:'Score', unit:'%', summary:'mean', chart:'line'}
  }, weeks:{[recordedWeek]:{...fixture, metrics}}};
  const book = journal(source);
  assert.deepEqual(book.weeks[0].metrics.map(m => m.value), [8, 72]);
  const {article, post} = render(book, recordedWeek);
  for (const html of [render(book).article, article, post]) {
    assert.ok(html.includes('Sun <b>2h</b>') && html.includes('Sun <b>84%</b>'));
    assert.match(html, /class="plot" viewBox="0 0 6 1"/);
  }
  assert.throws(() => journal({...source, days:source.days.slice(0, 6)}), /seven day labels/);
  metrics[0].values.pop();
  assert.throws(() => journal(source), /metric/);
});

test('archive search recognizes week links and keeps ordinary searches intact', () => {
  const {id, url} = journal(data).latest;
  for (const input of [id, url, '  ' + url + '?ref=share#results  ', 'http://localhost:8642/project/' + id.toUpperCase()])
    assert.equal(archiveQuery(input).id, id);
  assert.equal(archiveQuery(url + 'extra').id, undefined);
  assert.deepEqual(archiveQuery('  Study   TIME '), {query:'study time', id:undefined});
});

function checkDiscussion(article) {
  assert.equal(article.match(/id="discussion"/g)?.length, 1);
  assert.match(article, />Highlighted data<\/h3>.*?<\/figure>.*?<h2[^>]*>Discussion<\/h2>.*?id="discussion"/s);
}

test('the weekly grid shows every record only on its hypothesis page', () => {
  const book = journal(data);
  assert.doesNotMatch(render(book).article, /id="observations"/);
  for (const {id, observations, metrics} of book.weeks) {
    if (!observations) continue;
    const records = log;
    const {article, post} = render(book, id, records);
    assert.doesNotMatch(post, /id="observations"|<template|data-records=/);
    assert.ok(article.indexOf('id="observations"') > article.indexOf('class="cards"'));
    const [summary, timeline] = article.split('<figure id="all-data">');
    checkDiscussion(summary);
    assert.doesNotMatch(timeline, /id="discussion"/);
    const caption = timeline.match(/<figcaption>.*?<\/figcaption>/s)[0];
    const download = `href="../${id}-data.zip" download="${id}-data.zip" aria-label="Download this week’s data (${id})"`;
    assert.match(caption, /<h2 id="all-data-title">All data<\/h2>/);
    assert.ok(caption.includes(download));
    const picker = timeline.match(/<nav class="day-picker"[\s\S]*?<\/nav>/)[0];
    assert.match(picker, /<button[^>]*>.*#icon-expand_more.*<\/button>/);
    assert.equal(picker.match(/<a [^>]+>[^<]+<\/a>/g).length, 7);
    assert.equal(summary.match(/scope="row"/g).length, 7);
    assert.equal(timeline.split('<td')[0].match(/<time>\d\d:00<\/time>/g).length, 7 * 24);
    const linked = metrics.filter(m => records.sources.some(source => source.metric === m.key));
    for (const table of [summary, timeline, post])
      assert.equal(table.match(/scope="col"/g).length, 1 + records.sources.length + metrics.length - linked.length);
    assert.doesNotMatch(article, /Example data|href="data.json"|data-info=|Weekly timeline|Ends \d\d:/);
    for (let d = 1; d <= 7; d++) {
      assert.ok(timeline.includes(`href="#day-${d}"`));
      assert.ok(timeline.includes(`id="day-${d}"`));
    }
    assert.equal(article.split(download).length - 1, 3);
    assert.ok(summary.indexOf(download) > summary.indexOf('id="results"'));
    assert.ok(timeline.lastIndexOf(download) > timeline.indexOf('</table>'));
    assert.match(timeline, /<span>Download this week’s data<\/span>/);
    const entries = records.sources.flatMap(s => s.records);
    assert.equal(article.match(/class="observation"/g)?.length ?? 0, entries.length);
    const refs = [...timeline.matchAll(/data-records="([^"]+)" data-index="(\d+)"/g)];
    assert.equal(refs.length, entries.length);
    assert.equal(new Set(refs.map(m => m[0])).size, entries.length);
    for (const [, id] of refs) assert.ok(summary.includes(`<template id="${id}"`));
    for (const {path} of entries.flatMap(r => r.media || [])) assert.ok(article.includes(`data-media="${path}"`));
    for (const source of records.sources.filter(s => s.metric)) {
      const observed = data.days.map((_, i) => summarize(source.records.filter(r => r.day === i+1).map(r => r.value), 'sum'));
      assert.deepEqual(observed, metrics.find(m => m.key === source.metric).values);
    }
  }
});

test('highlights appear once in chart order, including weeks without source files', () => {
  const metrics = [
    {key:'a', values:[0, null, null, null, null, null, 2]},
    {key:'b', values:[70, 90, 80, 90, 60, 80, 90]}
  ];
  const measures = {a:{name:'Time', unit:'h', summary:'sum'}, b:{name:'Score', unit:'%', summary:'mean'}};
  const id = recordedWeek;
  const book = journal({...data, measures, weeks:{[id]:{...fixture, metrics}}});
  const sources = [{name:'Quiz log', metric:'b', records:[{day:7, title:'9 of 10 correct'}]}];
  for (const records of [undefined, {week:id, sources}]) {
    const {article, post} = render(book, id, records);
    assert.doesNotMatch(article, /id="all-data"/);
    assert.doesNotMatch(article, /data-scroll="download"/);
    assert.match(article, /data-scroll="discussion-heading"/);
    assert.doesNotMatch(post, /class="skip/);
    assert.equal(article.split(`download="${id}-data.zip"`).length - 1, 2);
    checkDiscussion(article);
    const grid = article.split('<table')[1].split('</table>')[0];
    assert.equal(grid.match(/scope="col"/g).length, 3);
    assert.match(grid, /Time<small>2h total.*Score<small>.*80% daily avg/);
    assert.match(grid, /Mon<small>.*?<td>0h<\/td><td>70%<\/td>/);
    assert.match(grid, /Sun<small>.*?<td>2h<\/td>.*?90%/);
    assert.match(post, /Mon<small>.*?<td>0h<\/td><td>70%<\/td>/);
    assert.match(post, /Tue<small>.*?No records">—<\/td><td>90%<\/td>/);
    assert.match(post, /Sun<small>.*?<td>2h<\/td><td>90%<\/td>/);
    if (records) assert.match(grid, /9 of 10 correct/);
  }
});

test('one continuous clock handles overlapping, overnight and untimed records', () => {
  const book = journal(data);
  const week = book.weeks[0].id;
  const entries = [
    {day:2, time:'00:05', title:'Later'},
    {day:1, time:'23:30', end:'00:30', title:'Across midnight'},
    {day:2, time:'00:45', title:'After'},
    {day:7, title:'No timestamp'},
    {day:7, time:'12:00', title:'Sunday <test>'}
  ];
  const sources = [{name:'Log', records:entries}];
  const {article} = render(book, week, {week, sources});
  const grid = article.split('<figure id="all-data">')[1];
  assert.match(grid, /--start:1410;--span:60;--lanes:2;--lane:0/);
  assert.match(grid, /class="point" style="--start:1445;--span:0;--lanes:2;--lane:1/);
  assert.match(grid, /--start:1485;--span:0;--lanes:1/);
  assert.match(grid, /--start:9360;/);
  assert.match(grid, /Sunday &lt;test&gt;/);
  assert.match(grid, /No time.*No timestamp/);
  assert.equal(grid.match(/--start:/g).length, 4);
  const late = [{name:'Log', records:[{day:7, time:'23:55', end:'01:00', title:'Last'}]}];
  const sunday = render(book, week, {week, sources:late}).article;
  assert.match(sunday, /--after:60/);
  assert.match(sunday, /--start:10075;--span:65/);
  entries[0].time = '25:30';
  assert.throws(() => render(book, week, {week, sources}), /Invalid local time/);
});

test('recorded durations keep their scale independently of the tap target', () => {
  const book = journal(data);
  const week = recordedWeek;
  const grid = render(book, week, log).article.split('<figure id="all-data">')[1];
  assert.match(grid, /--before:8;/);
  assert.match(grid, /Sleep · 7h 20m.*--start:-8;--span:440;/);
  assert.match(grid, /Sleep · 8h 5m.*--start:1423;--span:485;/);
  assert.match(grid, /<span>Sleep<\/span><time datetime="PT440M">7h 20m<\/time>/);
  assert.match(grid, /<span>Session<\/span><time datetime="PT120M">2h<\/time>/);
  assert.match(grid, /<span class="event-label"><span>Event<\/span><\/span>/);
  const records = [
    {day:1, time:'02:10', end:'02:15', title:'Short'},
    {day:1, time:'02:16', durationMinutes:3, title:'From start'},
    {day:1, end:'03:00', durationMinutes:10, title:'From end'}
  ];
  const sources = [{name:'Log', records}];
  const {article} = render(book, week, {week, sources});
  assert.match(article, /--start:130;--span:5;/);
  assert.match(article, /--start:136;--span:3;/);
  assert.match(article, /--start:170;--span:10;/);
  records[1].durationMinutes = -1;
  assert.throws(() => render(book, week, {week, sources}), /duration/);
});

test('any source can show multiple entries, missing days and escaped text', () => {
  const book = journal(data);
  const week = book.weeks[0];
  const entry = {day:7, title:'One <two>', text:'</template><img src=x>', value:0};
  const records = {week:week.id, sources:[{name:'New source', records:[entry, {...entry, title:'Next'}]}]};
  const {article, post} = render(book, week.id, records);
  assert.match(post, /<td>One &lt;two&gt;<small>\+1<\/small><\/td>/);
  assert.doesNotMatch(post, /<img|&lt;img/);
  assert.equal(article.match(/aria-label="No records"/g).length, 6);
  assert.match(article, /One &lt;two&gt;/);
  assert.match(article, /<small>0<\/small>/);
  assert.doesNotMatch(article, /<img src=x>|undefined/);
  entry.media = [{type:'image',path:'../private.png'}];
  assert.throws(() => render(book, week.id, records), /attachment/);
});

test('invalid readings fail before publication, and study text stays text', () => {
  const week = {...fixture, question: '</script><img src=x>'};
  const book = {...data, weeks:{'2026-w02':week}};
  assert.doesNotMatch(render(journal(book), '2026-w02').article, /<img src=x>/);
  week.metrics = [{...week.metrics[0], values:[1]}];
  assert.throws(() => journal(book), /metric/);
});
