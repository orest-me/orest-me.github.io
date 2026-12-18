import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dataFile, escape, journal, render, siteName } from './src/render.js';
import { writeWeekZip } from './src/downloads.mjs';
import { pageHTML } from './src/page.mjs';
import { makePosts } from './src/posts.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const read = file => readFileSync(file, 'utf8');
const book = journal(JSON.parse(read('data.json')));
const {site, author, repository, note} = book.data;
const home = new URL(site);

// Validate the whole archive before replacing the generated site.
const posts = book.weeks.map(({id, title, url, observations}) => {
  const records = observations && JSON.parse(read(observations));
  const source = records ? ` · [Weekly records](${site}${observations})` : '';
  const entry = `- [${id} — ${title}](${url})${source} · [Week’s data (ZIP)](${site}${dataFile(id, 'zip')})`;
  return {id, records, ...render(book, id, records), entry};
});
const pages = [{id:'', ...render(book)}, ...posts,
  ...Array.from(book.baselinePages.keys(), id => ({id, ...render(book, id)}))];
rmSync('dist', {recursive:true, force:true});
mkdirSync('dist');
cpSync('assets', 'dist/assets', {recursive:true, filter: path => !path.endsWith('.DS_Store')});
copyFileSync('data.json', 'dist/data.json');
copyFileSync('CNAME', 'dist/CNAME');
for (const {id, records} of posts) writeWeekZip('dist', book.data, id, records);

for (const page of pages) {
  const path = page.id ? 'dist/' + page.id : 'dist';
  mkdirSync(path, {recursive:true});
  writeFileSync(path + '/index.html', pageHTML(book.data, page));
}
writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${site}sitemap.xml\n`);
writeFileSync('dist/sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  pages.map(({id}) => `  <url><loc>${escape(site + (id ? id + '/' : ''))}</loc></url>`).join('\n') +
  '\n</urlset>\n');
writeFileSync('dist/llms.txt', [
  '# ' + siteName + ' by ' + author, '',
  '> One personal experiment per ISO week. The results describe one person and cannot establish causation.', '',
  '- [Weekly measurements](' + site + 'data.json)',
  '- [Dashboard and method](' + site + ')',
  '- [Source repository](' + repository + ')', '',
  'Join each weeks[id].metrics[].key to measures for units and summary. The first metric is primary.',
  'Values run Monday through Sunday. Include all seven days in totals, skip null readings and keep zeros.',
  'dailyTarget is a single goal or seven daily goals. Score only positive goals, each against its own reading.',
  'Baseline arrays are historical weeks in chronological order. Keep them separate from the experiment.',
  'Each optional observations path links to the week’s source records.',
  note || '', '', '## Hypotheses', '',
  ...posts.map(post => post.entry), ''
].join('\n'));

await makePosts(posts, home.hostname);
