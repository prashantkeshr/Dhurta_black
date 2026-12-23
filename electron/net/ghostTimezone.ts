import type { WebContents } from 'electron'

// Ghost tabs report UTC. A page script can't do this alone: workers and embedded
// frames from other sites read the clock straight from the engine. So the engine
// itself is told, for the tab and for every frame and worker it starts.
//
// Don't set TZ=UTC for the whole app instead. That also changes normal tabs, and
// YouTube stops playing after about 45 seconds when the clock says UTC but the
// address is somewhere else.
export async function forceUtc(wc: WebContents): Promise<void> {
  const dbg = wc.debugger
  // A tab that has never loaded anything has no page process to answer yet.
  const fresh = !wc.getURL()
  if (fresh) await wc.loadURL('about:blank')
  const apply = async (sessionId?: string) => {
    await dbg.sendCommand('Emulation.setTimezoneOverride', { timezoneId: 'UTC' }, sessionId)
  }
  // New frames and workers wait until they have been told, so none starts too early.
  const watch = (sessionId?: string) =>
    dbg.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId)

  dbg.on('message', async (_e, method, params) => {
    if (method !== 'Target.attachedToTarget') return
    const id: string = params.sessionId
    // Workers run in their frame's process, which is already on UTC. A frame must
    // have answered both commands before it is let go, or it never starts.
    if (params.targetInfo?.type === 'iframe') await Promise.allSettled([apply(id), watch(id)])
    dbg.sendCommand('Runtime.runIfWaitingForDebugger', {}, id).catch(() => {})
  })
  dbg.attach('1.3')
  // Rejects when it can't be applied; the Ghost tab is then not opened.
  await apply()
  await watch()
  if (fresh) wc.navigationHistory.clear()
}
