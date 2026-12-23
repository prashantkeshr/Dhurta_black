import React, { useCallback, useEffect, useState } from 'react'
import type { DataUsage } from '../types'

export function formatBytes(n: number): string {
  if (n < 1024) return `${Math.round(n)} B`
  const u = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024, i = 0
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`
}

/** The next round number of bytes above the highest bar, so the axis reads cleanly. */
function niceMax(n: number): number {
  if (n <= 0) return 1024 * 1024
  const unit = 1024 ** Math.floor(Math.log(n) / Math.log(1024)), v = n / unit
  return ([1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => s >= v) ?? 1024) * unit
}

const RANGES = [7, 30, 90]
const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, opts)
const link = 'text-[12px] text-muted underline-offset-2 transition-colors hover:text-text hover:underline'

/** Data used per day and per site. Bars take the page's --omni colour. */
export default function DataUsageCard() {
  const [days, setDays] = useState(7)
  const [data, setData] = useState<DataUsage | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const [asking, setAsking] = useState(false)

  const load = useCallback(() => { window.dhurta?.getDataUsage(days).then(setData).catch(() => {}) }, [days])
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t) }, [load])

  const setOn = async (on: boolean) => { await window.dhurta.setSetting('dataUsage', String(on)); setTimeout(load, 2100); setData(d => d && { ...d, enabled: on }) }
  const reset = async () => { await window.dhurta.clearDataUsage(); setAsking(false); load() }

  if (!data) return <p className="text-[12px] text-muted">Reading the counter…</p>

  const max = niceMax(Math.max(...data.daily.map(d => d.bytes)))
  const topSite = Math.max(1, ...data.sites.map(s => s.bytes))
  const every = days === 7 ? 1 : days === 30 ? 5 : 15

  return (
    <div data-usage>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="omni-num text-[32px] font-semibold leading-none text-text">{formatBytes(data.total)}</p>
          <p className="mt-1.5 text-[12px] text-text-dim">downloaded in the last {days} days, about {formatBytes(data.today)} of it today</p>
        </div>
        <div role="group" aria-label="Time range" className="flex rounded-lg border border-border p-0.5">
          {RANGES.map(r => (
            <button key={r} type="button" aria-pressed={r === days} onClick={() => { setDays(r); setHover(null) }}
              className={`rounded-md px-3 py-1 text-[12px] transition-colors ${r === days ? 'bg-surface-3 text-text' : 'text-text-dim hover:text-text'}`}>{r} days</button>
          ))}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[1.7fr_1fr]">
        {table ? (
          <div className="max-h-[210px] overflow-y-auto">
            <table className="w-full text-left text-[12px] tabular-nums">
              <thead><tr className="text-text-dim"><th className="pb-1 font-medium">Day</th><th className="pb-1 text-right font-medium">Data</th><th className="pb-1 text-right font-medium">Requests</th></tr></thead>
              <tbody>{[...data.daily].reverse().map(d => (
                <tr key={d.day} className="border-t border-border/60 text-text"><td className="py-1">{dayLabel(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td className="text-right">{formatBytes(d.bytes)}</td><td className="text-right">{d.requests.toLocaleString()}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : (
          <div className="flex gap-2">
            <div className="flex h-[180px] w-12 shrink-0 flex-col justify-between text-right text-[11px] leading-none tabular-nums text-text-dim">
              <span>{formatBytes(max)}</span><span>{formatBytes(max / 2)}</span><span>0</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="relative flex h-[180px] items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
                {[0, 50, 100].map(p => <span key={p} aria-hidden className="absolute inset-x-0 h-px bg-border/60" style={{ bottom: `${p}%` }} />)}
                {data.daily.map((d, i) => (
                  <button key={d.day} type="button" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                    aria-label={`${dayLabel(d.day, { day: 'numeric', month: 'long' })}: ${formatBytes(d.bytes)}, ${d.requests} requests`}
                    className="relative z-[1] flex h-full min-w-0 flex-1 cursor-default items-end justify-center focus-visible:outline-none">
                    <span className="omni-bar block w-full max-w-[28px] rounded-t-[4px]" style={{ height: d.bytes ? `max(2px, ${(d.bytes / max) * 100}%)` : 0, opacity: hover === null || hover === i ? 1 : .45, animationDelay: `${Math.min(i * 18, 500)}ms` }} />
                  </button>
                ))}
                {hover !== null && data.daily[hover] && (
                  <div role="status" className="pointer-events-none absolute -top-2 z-[2] -translate-y-full whitespace-nowrap rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-[12px] shadow-lg"
                    style={hover > data.daily.length / 2 ? { right: `${(1 - (hover + 1) / data.daily.length) * 100}%` } : { left: `${(hover / data.daily.length) * 100}%` }}>
                    <span className="font-semibold text-text">{formatBytes(data.daily[hover].bytes)}</span>
                    <span className="ml-2 text-text-dim">{dayLabel(data.daily[hover].day, { weekday: 'short', day: 'numeric', month: 'short' })} · {data.daily[hover].requests.toLocaleString()} requests</span>
                  </div>
                )}
              </div>
              <div className="mt-1.5 flex gap-[2px] text-[11px] text-text-dim">
                {data.daily.map((d, i) => (
                  <span key={d.day} className="relative h-4 min-w-0 flex-1">
                    {(data.daily.length - 1 - i) % every === 0 && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{days === 7 ? dayLabel(d.day, { weekday: 'short' }) : dayLabel(d.day, { day: 'numeric', month: 'short' })}</span>}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="min-w-0">
          <h3 className="text-[12px] font-medium text-text-dim">Sites that used the most</h3>
          {data.sites.length === 0 && <p className="mt-2 text-[12px] text-muted">Nothing counted yet. Open a few pages and this fills in.</p>}
          <ul className="mt-2 space-y-2">
            {data.sites.slice(0, 6).map(s => (
              <li key={s.site} title={`${s.site}: ${formatBytes(s.bytes)}, ${s.requests.toLocaleString()} requests`}>
                <div className="flex justify-between gap-3 text-[12px]"><span className="truncate text-text">{s.site}</span><span className="shrink-0 tabular-nums text-text-dim">{formatBytes(s.bytes)}</span></div>
                <span className="omni-fill mt-1 block h-1.5 rounded-r-[4px]" style={{ width: `max(2px, ${(s.bytes / topSite) * 100}%)` }} />
              </li>
            ))}
          </ul>
        </div>
      </div>

      <p className="mt-4 text-[12px] leading-relaxed text-text-dim">
        Since you opened Dhurta: about {formatBytes(data.session.bytes)}{data.session.ghostBytes > 0 && `, ${formatBytes(data.session.ghostBytes)} of it in Ghost tabs, which is never saved`}.
        {data.session.unsized > 0 && ` ${data.session.unsized.toLocaleString()} responses didn't say how big they were and aren't included.`} Counted and kept on this device for 90 days.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" className={link} onClick={() => setTable(t => !t)}>{table ? 'Show chart' : 'Show as table'}</button>
        <button type="button" className={link} onClick={() => setOn(!data.enabled)}>{data.enabled ? 'Stop counting' : 'Start counting'}</button>
        {asking
          ? <span className="text-[12px] text-text">Delete all saved counts? <button type="button" className="ml-2 text-danger hover:underline" onClick={reset}>Delete</button><button type="button" className={`ml-3 ${link}`} onClick={() => setAsking(false)}>Keep</button></span>
          : <button type="button" className={link} onClick={() => setAsking(true)}>Reset counter</button>}
        {!data.enabled && <span className="text-[12px] text-warning">Counting is off</span>}
      </div>
    </div>
  )
}
