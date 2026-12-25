const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'https://preview-chat-b8b5eea7-38dd-4df5-a6f3-a4af36a0d367.space-z.ai';
const OUT = '/tmp/old-site';
async function dump(page, url, name) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3000);
    const text = await page.evaluate(() => document.body.innerText);
    fs.writeFileSync(`${OUT}/${name}.txt`, `URL: ${url}\n\nTEXT:\n${text}`);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
    console.log(`[ok] ${name}: ${text.length}`);
  } catch (e) { console.log(`[err] ${name}: ${e.message.slice(0,100)}`); }
}
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1360, height: 900 } });
  for (const [href, name] of [['/faq','_faq2'], ['/contacts','_contacts2'], ['/telegram-bot','_tg'], ['/dashboard','_dashboard'], ['/for-suppliers','_forsuppliers'], ['/help','_help'], ['/gift-certificates','_cert2'], ['/services-shop','_services2']]) {
    await dump(p, BASE + href, name);
  }
  await b.close();
  console.log('DONE2');
})();
