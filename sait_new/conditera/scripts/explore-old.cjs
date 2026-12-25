// Сборка карты старой версии Conditera: тексты секций, ссылки, скриншоты.
const { chromium } = require('playwright');
const fs = require('fs');

const BASE = 'https://preview-chat-b8b5eea7-38dd-4df5-a6f3-a4af36a0d367.space-z.ai';
const OUT = '/tmp/old-site';
fs.mkdirSync(OUT, { recursive: true });

async function dumpPage(page, url, name, depth = 0) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(2500);
    const text = await page.evaluate(() => document.body.innerText);
    const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter(Boolean))]);
    fs.writeFileSync(`${OUT}/${name}.txt`, `URL: ${url}\n\nLINKS:\n${links.join('\n')}\n\nTEXT:\n${text}`);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
    console.log(`[ok] ${name}: ${text.length} chars, ${links.length} links`);
    return links;
  } catch (e) {
    console.log(`[err] ${name}: ${e.message.slice(0, 120)}`);
    return [];
  }
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });

  const homeLinks = await dumpPage(page, BASE + '/', 'home');
  // мобильная главная
  const mob = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await mob.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await mob.waitForTimeout(2000);
  await mob.screenshot({ path: `${OUT}/home-mobile.png`, fullPage: false });
  const burger = await mob.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).filter(Boolean));
  fs.writeFileSync(`${OUT}/home-mobile-buttons.txt`, burger.join('\n'));
  // раскрыть мобильное меню, если есть
  const burgerBtn = mob.locator('button[aria-label*="меню" i], button[aria-label*="Меню" i], button[aria-label*="menu" i]').first();
  if (await burgerBtn.count()) {
    await burgerBtn.click().catch(() => {});
    await mob.waitForTimeout(1200);
    await mob.screenshot({ path: `${OUT}/home-mobile-menu.png`, fullPage: false });
    const menuText = await mob.evaluate(() => document.body.innerText);
    fs.writeFileSync(`${OUT}/home-mobile-menu.txt`, menuText);
  }

  // внутренние страницы (по ссылкам с главной)
  const internal = [...new Set(homeLinks.filter((h) => h.startsWith('/') && !h.startsWith('/_')))].slice(0, 40);
  console.log('internal:', internal.join(' '));
  let done = 0;
  for (const href of internal) {
    if (done >= 18) break;
    const name = href.replace(/\//g, '_').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'root';
    if (fs.existsSync(`${OUT}/${name}.txt`)) continue;
    await dumpPage(page, BASE + href, name);
    done += 1;
  }
  await browser.close();
  console.log('DONE');
}
main().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
