import { existsSync, readFileSync } from 'node:fs';
import { escape, icon, siteName } from './render.js';

const file = path => new URL('../' + path, import.meta.url);
const read = path => readFileSync(file(path), 'utf8');
const dataURL = (path, type) => 'data:' + type + ';base64,' + readFileSync(file(path)).toString('base64');

// Both the page and the weekly PNG use the same embedded font.
const font = 'assets/fonts/google-sans-flex.woff2';
export const stylesheet = read('src/style.css').replace(font, dataURL(font, 'font/woff2'));
const avatar = existsSync(file('assets/avatar.png'))
  ? `<img src="${dataURL('assets/avatar.png', 'image/png')}" width="44" height="44" alt="">` : '';
const licenses = ['assets/fonts/google-sans-flex-LICENSE.txt', 'assets/material-symbols-LICENSE.txt']
  .map(path => `<!-- ${path}\n${read(path)} -->`).join('\n');
const symbols = read('assets/material-symbols.svg')
  .replace('<svg ', '<svg hidden aria-hidden="true" ')
  .replaceAll('<symbol id="', '<symbol id="icon-');

// The renderer has no imports. Put it in the same inline module as its only
// browser consumer, escaping closing tags inside the renderer's HTML strings.
const script = (read('src/dashboard.js')
  .replace(/^import .* from '\.\/render\.js';/, () => read('src/render.js')) + '\n' + read('src/analytics.js'))
  .replace(/<\/script/gi, '<\\/script');

const layout = read('src/layout.html').replace(/{{icon:(\w+)}}/g, (_, name) => icon(name));
const detail = layout.replace(/<!-- Home sections -->[\s\S]*?<!-- End home sections -->/, '');

function attachments(media) {
  const files = {};
  for (const [path, type] of media ?? []) {
    const ext = path.split('.').at(-1).toLowerCase();
    const format = {jpg:'jpeg', svg:'svg+xml', mp3:'mpeg', m4a:'mp4', mov:'quicktime'}[ext] ?? ext;
    files[path] = dataURL(path, type + '/' + format);
  }
  return JSON.stringify(files);
}

export function pageHTML({site, email, repository}, page) {
  const {id, article, archive} = page;
  const fields = {
    ...page, siteName, name:new URL(site).hostname, home:id ? '../' : './', email, repository,
    type:id ? 'article' : 'website'
  };
  const markup = {article, archive, stylesheet, script, avatar, symbols, licenses, media:attachments(page.media)};
  return (id ? detail : layout).replace(/{{(\w+)}}/g, (_, key) => {
    if (Object.hasOwn(markup, key)) return markup[key];
    if (!Object.hasOwn(fields, key)) throw Error('Unknown template field ' + key);
    return escape(fields[key]);
  });
}
