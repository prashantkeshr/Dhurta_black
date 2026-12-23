import { parentPort } from 'worker_threads'
import { FiltersEngine, adsAndTrackingLists } from '@cliqz/adblocker'

// Downloads and compiles the filter lists off the main thread: compiling takes
// most of a second, which would freeze the whole browser.
FiltersEngine.fromLists(fetch, adsAndTrackingLists).then(
  engine => parentPort!.postMessage({ data: engine.serialize() }),
  err => parentPort!.postMessage({ error: String(err?.message ?? err) }),
)
