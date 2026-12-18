# Open Source Life

One personal experiment per ISO week. The [data](data.json) and [method](src/layout.html) are public so anyone can check a result or repeat the test.

## Method

Before Monday, write a descriptive title, prediction and method. Choose one primary outcome, a target and the days to measure. After the last scheduled reading, discuss the result, missing observations, other explanations and what to try next. A single week cannot establish causation.

## Data

Edit [data.json](data.json) for weekly updates. Each lowercase ID under `weeks` is the permanent page path, such as `/2026-w51/`. Use `title`, `hypothesis`, `method` and `metrics`. Older records can use `question` in place of `title`. For a study protocol, add `background`, `measurement`, `reviewPlan` and `limitations`. Add `discussion` after the review. The page keeps the original plan available.

Define each measurement once in `measures`. Reference it by `key` in a week's ordered list. The first is primary.

- Enter seven daily values in `days` order, Monday through Sunday. Zero is observed. Use `null` for missing or pending readings.
- Use `target` for a weekly summary or `dailyTarget` for one goal repeated every day or seven goals in Monday–Sunday order. All readings contribute to totals. Only positive goals count toward the score. For Deferred Optimization the target is 21,600 seconds Monday through Saturday and zero on Sunday.
- The primary metric’s optional `baseline` holds seven-value arrays for consecutive preceding weeks, oldest first. A dashed outline marks a missing reading. Durations display to the nearest minute. Each row links to its week. Weeks with only baseline readings keep the same URL when a hypothesis is published.
- Use `sum` for durations or counts, `mean` for a daily average, or `last` for the latest recorded value. An empty series has no result. Set `chart` to `line` or omit it for bars.
- Keep the unit and definition stable per key. Without a target, a complete previous week can serve as a comparison.
- Set `updatedAt` to an ISO timestamp with an offset, or leave it null. The site serves static files. Only the local import command reads private sources.

**Highlighted data** lists daily measurements in chart order. The optional `observations` file adds source records. Set a source’s `metric` to an existing key to attach its records to that column. Other sources get their own columns. Opening a cell shows all its entries, full text and attached images, audio or video. Add review notes and reasons for shortfalls to the [weekly records](assets/records/2026-w51.json) using `day`, `title` and optional `text`.

**All data** aligns sources from Monday through today in the journal’s time zone. Completed weeks show all seven days. The date picker appears from Tuesday onward. Use day numbers 1–7 and local `HH:mm` times. Open any bar or marker for the original record.

- Use `time` and `end` for an interval. An end earlier than the start falls on the next day.
- Use `durationMinutes` with either `time` or `end` for a measured duration anchored at one end. Sleep totals extend back from wake-up on the reported day. Their length shows minutes asleep, excluding awake time. The bar’s top does not establish bedtime.
- Use `durationSeconds` for timers. The timeline displays local start times to the minute and keeps the exact tracked duration.
- A single timestamp appears as a marker. Untimed entries appear separately below the clock. Weeks without timestamps show only the daily table.

**Download this week’s data** saves only the selected hypothesis. The buttons beside **Results** and **All data** save the same ZIP. It contains that week’s measurements and definitions, plus its source records and attached media. The records and media keep their published paths. Everything under `assets/` is public when deployed.

## Import a week locally

Run `npm run sync` on the Mac to import the current experiment and rebuild the site when readings change. Use `npm run sync -- 2026-w51` to select a week. Add `--data-only` after the week to review the JSON before building. This is an on-demand import. The browser only refreshes the published snapshot.

Choose sources in each week's records file with the optional `import` field. Sources without it stay manual. See [Week 51](assets/records/2026-w51.json).

- `toggl` reads completed timers from the o-OS archive, filters by `project` and optional description `prefix`, then updates the linked `metric` in seconds. It keeps the latest snapshot per timer, splits at local midnight and counts overlaps once. The site gets a generic title and timing data.
- `notes` reads the full text of `YYYYMMDDHHmm.md` files in the selected week. Use `summary` set to `count` for a daily count.
- `review` reads `YYYY_WW_D.md` using the ISO year, week and weekday. A line such as `Task switches: 0` supplies an explicit reading. A manually reviewed `inferred` value is labeled and remains valid only while the note stays unchanged.
- `sleep` reads completed Mi Fitness sleep estimates by wake date. Use `summary` set to `duration` for a daily total. Sleep stays separate from study.

The defaults are `~/o_data/Current Hypothesis Log` and `~/Library/Application Support/o-OS/archive/Data/Records.sqlite`. Override them with `HYPOTHESIS_LOG` and `OOS_DB`. Use a dedicated folder for notes intended for publication. The build includes their text in the page and ZIP. A day without source entries keeps any previous reading.

## Saving a page

Use **⌘S** or **Ctrl+S** and choose **HTML only** for a single file. Each generated page contains its styles, font, icons, avatar, JavaScript and any media from its own records. Large attachments increase the size of the page.

Open the file locally to read the saved measurements, search the archive or inspect records without a connection. Local copies never poll for updates. Other weeks and **View original** lead back to the published site. The PNG and ZIP downloads are available on the live page.

## Reproduce the site

Use Node.js 24, Google Chrome and the `zip` and `unzip` commands. The build uses Playwright Core to render PNGs. The published site needs no server code. Google Analytics and Yandex Metrica load only on the public hostname; local previews and saved offline copies do not load analytics.

```sh
npm ci --ignore-scripts
node --test
node build.mjs
python3 -m http.server 8642 --bind 127.0.0.1 --directory dist
```

Open [the local dashboard](http://127.0.0.1:8642/). Rebuild after edits. The builder replaces `dist/` with static HTML, assets, `data.json`, `robots.txt`, `sitemap.xml` and an `llms.txt` index. A browser checks the published data every five minutes and keeps its last valid view if a request fails.

## Search and analytics

The existing Google Search Console domain property and Yandex Webmaster site already verify `orest.me`, so no extra verification meta tags are required. `src/analytics.js` uses Google Analytics `G-BV6213GEFQ` and Yandex Metrica `99514998`. The generated sitemap lists the homepage, published hypotheses and baseline pages.

## Weekly images

On a hypothesis page, select the image icon between **Copy for AI** and **Share** to preview and download the week’s 1600 × 900 PNG. The week ID, title and prediction sit beside the charts. The table below them shows daily readings and short record labels. Open the cells on the page for full records and media.

Each build writes `dist/posts/<week-id>.png`. On pushes to `main`, GitHub Actions also saves changed images to the dedicated `post-images` branch. That job needs permission to write to the branch.

## Fork

1. Replace the experiment and its records with your own. Set `author`, `email`, `timeZone`, `site` (HTTPS, trailing slash) and `repository` (GitHub URL). Include the project path in `site` if needed.
2. Replace or remove `assets/avatar.png`. Edit the explanation in [src/layout.html](src/layout.html) to describe your method.
3. Serve `dist/` on a static host or select **GitHub Actions** in [Pages settings](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). The [workflow](.github/workflows/pages.yml) tests and publishes on pushes to `main`.

**Copy for AI** copies the selected record, public sources and a prompt for comparison or replication. Small measurement files are included. For comparisons across all weeks, use [data.json](data.json). The site sends nothing to an AI service.
