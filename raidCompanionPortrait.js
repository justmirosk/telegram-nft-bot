async function renderCompanionPortrait(miniBeany, beast) {
  const sources = [miniBeany, beast]
  if (!sources.every(source => /^https:\/\/nft(?:2)?-cdn\.alchemy\.com\/(?:bnb|eth)-mainnet\/[a-z0-9_-]+$/i.test(source))) {
    throw new Error('Unsupported companion portrait source')
  }

  const { chromium } = require('playwright-core')
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    timeout: 10000,
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 560 } })
    await page.setContent(`<style>
      * { box-sizing: border-box }
      body { margin: 0; height: 100vh; display: flex; gap: 18px; padding: 18px;
        background: linear-gradient(135deg,#40251d,#271a35 55%,#111520); color: #ffe4a3;
        font: bold 22px sans-serif; text-align: center }
      figure { margin: 0; width: 50%; min-width: 0; display: grid; grid-template-rows: 1fr auto;
        padding: 8px; border: 2px solid #bd914a; border-radius: 14px; background: #14111b }
      img { width: 100%; height: 100%; object-fit: contain; min-height: 0 }
      figcaption { padding: 8px }
    </style>
    <figure><img src="${miniBeany}" alt=""><figcaption>MiniBeany</figcaption></figure>
    <figure><img src="${beast}" alt=""><figcaption>Beast</figcaption></figure>`, {
      waitUntil: 'load', timeout: 8000,
    })
    if (!await page.locator('img').evaluateAll(images => images.every(image => image.naturalWidth > 0))) {
      throw new Error('Companion portrait could not be loaded')
    }
    return await page.screenshot({ type: 'jpeg', quality: 90, timeout: 5000 })
  } finally {
    await browser.close()
  }
}

module.exports = { renderCompanionPortrait }
