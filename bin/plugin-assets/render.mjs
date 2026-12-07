// node render.mjs in.html out.png cssWidth cssHeight scale
import { chromium } from '/Users/marccastles/ClaudeCode/FormMonitor/node_modules/playwright/index.mjs';
const [ , , input, output, w, h, scale = '1' ] = process.argv;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +scale });
await page.goto('file://' + input);
await page.waitForTimeout(300);
await page.screenshot({ path: output });
await browser.close();
