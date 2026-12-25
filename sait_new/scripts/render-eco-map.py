# Рендер карты экосистемы в PNG (charts skill: playwright-css, Layout-подход)
import asyncio, os
from playwright.async_api import async_playwright

JOBS = [
    ('/home/z/my-project/scripts/eco-map.html', '/home/z/my-project/download/conditera-ecosystem-map.png', 1220),
    ('/home/z/my-project/scripts/eco-scenario.html', '/home/z/my-project/download/conditera-cake-scenario.png', 1220),
]

async def render(html_path, output_path, width, scale=2):
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={'width': width, 'height': 900}, device_scale_factor=scale)
        await page.goto(f'file://{html_path}', wait_until='networkidle')
        await page.wait_for_timeout(400)
        el = page.locator('#root')
        bbox = await el.bounding_box()
        if bbox:
            await page.set_viewport_size({'width': max(width, int(bbox['width'] + 60)), 'height': int(bbox['height'] + 60)})
            await page.wait_for_timeout(200)
        await el.screenshot(path=output_path)
        await browser.close()
        print(f'OK {output_path} ({os.path.getsize(output_path)/1024:.0f}KB)')

async def main():
    for job in JOBS:
        await render(*job)

asyncio.run(main())
