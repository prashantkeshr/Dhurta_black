// The browser's identity. Both forms report the real engine version: claiming a
// different one contradicts what scripts can measure and reads as a bot.
import { app } from 'electron'

const ENGINE = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`

/**
 * Normal tabs name this browser, as Edge and Opera do. Posing as plain Google
 * Chrome makes YouTube expect proof only Chrome can give; it then cuts playback
 * after about 40 seconds with "Something went wrong. Refresh or try again later."
 */
export const BROWSER_UA = `${ENGINE} DhurtaBlack/${app.getVersion()}`

/** Ghost tabs stay generic, so a visit can't be tied to the few people using this browser. */
export const GHOST_UA = ENGINE
