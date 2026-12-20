// The browser that draws frames and prototypes for scripts: the MCP server's screenshots and `specbeacon check`.
import { existsSync } from 'node:fs'

const INSTALLED = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']

/** Chrome or Chromium as installed on this machine, else Playwright's own. Throws with what to install. */
export async function launchBrowser() {
  let chromium
  try {
    ;({ chromium } = await import('playwright-core'))
  } catch {
    throw new Error('playwright-core is not installed.')
  }
  const executablePath = INSTALLED.find((p) => existsSync(p))
  try {
    return await chromium.launch(executablePath ? { executablePath } : {})
  } catch (e) {
    throw new Error(`No browser to draw the design: install Google Chrome (or run npx playwright install chromium). ${e.message.split('\n')[0]}`)
  }
}
