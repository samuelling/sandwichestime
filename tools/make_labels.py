#!/usr/bin/env python3
"""Print the labels: tools/labels/labels.html -> pictures.    python3 tools/make_labels.py OUT        (needs playwright and Chrome)"""
import asyncio, os, sys
from playwright.async_api import async_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1]; os.makedirs(out, exist_ok=True)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'))
        for k, w, h, s in (('pb', 2890, 580, 1.4), ('jelly', 2576, 580, 1.5), ('bag', 1600, 4460, 0.92)):
            pg = await b.new_page(viewport={'width': w, 'height': h}, device_scale_factor=s); await pg.goto('file://' + os.path.join(here, 'labels', 'labels.html') + '#' + k); await pg.evaluate('document.fonts.ready'); await pg.wait_for_timeout(300); await pg.screenshot(path=os.path.join(out, f'label_{k}.png'), omit_background=True, clip=dict(x=0, y=0, width=w, height=h)); await pg.close(); print('label', k)
        await b.close()
asyncio.run(main())
