// Headless Chromium, shared by the diagram renderer, the slide previews and the text measurer.
// On Vercel and Linux it uses @sparticuz/chromium; elsewhere set CHROME_PATH to a local Chrome.
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import config from './config.js';

let browserPromise = null;

async function launch() {
  const local = config.chromePath;
  const browser = await puppeteer.launch({
    executablePath: local || (await chromium.executablePath()),
    args: local ? ['--no-sandbox', '--font-render-hinting=none'] : [...chromium.args, '--font-render-hinting=none'],
    headless: true,
    defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
  });
  browser.on('disconnected', () => {
    browserPromise = null;
  });
  return browser;
}

export async function getBrowser() {
  if (!browserPromise) browserPromise = launch();
  try {
    return await browserPromise;
  } catch (err) {
    browserPromise = null;
    throw new Error(`Could not start the headless browser: ${err.message}`);
  }
}

/** Opens a fresh page, runs fn(page) and always closes the page. */
export async function withPage(fn, { width = 1280, height = 720, scale = 1 } = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width, height, deviceScaleFactor: scale });
    return await fn(page);
  } finally {
    await page.close().catch(() => {});
  }
}

export async function closeBrowser() {
  if (!browserPromise) return;
  const browser = await browserPromise.catch(() => null);
  browserPromise = null;
  if (browser) await browser.close().catch(() => {});
}
