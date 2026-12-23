/**
 * Build-time generator: emits dist-electron/injectionScripts.js from @dhurta/core.
 *
 * Tabs run sandboxed, and a sandboxed preload can only require('electron'). So
 * the three script strings are rendered from @dhurta/core (the single source of
 * truth) and then bundled, together with videoPlayer.js, into one
 * dist-electron/webviewPreload.js.
 *
 * Run automatically by `npm run build:electron`. Regenerate manually with:
 *   node electron/scripts/genInjection.cjs
 */
const fs = require('fs')
const path = require('path')
const esbuild = require('esbuild')

function main() {
  // Resolve the built CJS bundle of @dhurta/core. Its `build` must have run.
  let core
  try {
    core = require('@dhurta/core')
  } catch (err) {
    console.error(
      '[genInjection] Could not load @dhurta/core. Run `npm run build:core` first.',
    )
    throw err
  }

  const { buildBaselineScript, buildNoiseScript, buildWebRTCBlockScript, DESKTOP_PROFILE } = core

  const baselineScript = buildBaselineScript(DESKTOP_PROFILE)
  const fingerprintScript = buildNoiseScript(DESKTOP_PROFILE, {
    // Desktop sets the time zone in the engine, for Ghost tabs only (net/ghostTimezone.ts).
    timezone: false,
  })
  const webrtcBlockScript = buildWebRTCBlockScript()

  const banner =
    '// AUTO-GENERATED from @dhurta/core — DO NOT EDIT BY HAND.\n' +
    '// Regenerate: node electron/scripts/genInjection.cjs\n' +
    `// Ecosystem version: ${core.DHURTA_VERSION}\n`

  const body =
    banner +
    'module.exports = {\n' +
    `  baselineScript: ${JSON.stringify(baselineScript)},\n` +
    `  fingerprintScript: ${JSON.stringify(fingerprintScript)},\n` +
    `  webrtcBlockScript: ${JSON.stringify(webrtcBlockScript)}\n` +
    '}\n'

  const outDir = path.resolve(process.cwd(), 'dist-electron')
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true })
  }
  const outFile = path.join(outDir, 'injectionScripts.js')
  fs.writeFileSync(outFile, body, 'utf8')

  esbuild.buildSync({
    entryPoints: [path.resolve(process.cwd(), 'electron/webviewPreload.js')],
    outfile: path.join(outDir, 'webviewPreload.js'),
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'chrome156',
    external: ['electron'],
    alias: { 'dhurta-injection-scripts': outFile },
  })

  console.log(
    `[genInjection] Wrote ${outFile} ` +
      `(baseline ${baselineScript.length}b, noise ${fingerprintScript.length}b, webrtc ${webrtcBlockScript.length}b)`,
  )
}

main()
