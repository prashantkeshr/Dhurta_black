import React, { useState } from 'react'
import { Panel, PanelHeader, PanelSearch, PanelBody, EmptyState } from './PanelKit'
import Icon from '../ui/Icon'

interface ShortcutEntry {
  keys: string[]
  label: string
}

interface ShortcutGroup {
  title: string
  items: ShortcutEntry[]
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Navigation',
    items: [
      { keys: ['Ctrl', 'L'],        label: 'Focus address bar' },
      { keys: ['Ctrl', 'T'],        label: 'New tab' },
      { keys: ['Ctrl', 'W'],        label: 'Close current tab' },
      { keys: ['Alt', '←'],         label: 'Go back' },
      { keys: ['Alt', '→'],         label: 'Go forward' },
      { keys: ['Ctrl', 'R'],        label: 'Reload page' },
      { keys: ['F5'],               label: 'Reload page' },
      { keys: ['Ctrl', 'Shift', 'R'], label: 'Hard reload (bypass cache)' },
      { keys: ['Escape'],           label: 'Stop loading' },
    ],
  },
  {
    title: 'Tabs',
    items: [
      { keys: ['Ctrl', '1–8'],      label: 'Switch to tab 1–8' },
      { keys: ['Ctrl', '9'],        label: 'Switch to last tab' },
      { keys: ['Ctrl', 'Tab'],      label: 'Next tab' },
      { keys: ['Ctrl', 'Shift', 'Tab'], label: 'Previous tab' },
    ],
  },
  {
    title: 'Page',
    items: [
      { keys: ['Ctrl', 'F'],        label: 'Find in page' },
      { keys: ['Ctrl', 'P'],        label: 'Print page' },
      { keys: ['Ctrl', '+'],        label: 'Zoom in' },
      { keys: ['Ctrl', '-'],        label: 'Zoom out' },
      { keys: ['Ctrl', '0'],        label: 'Reset zoom' },
      { keys: ['F11'],              label: 'Toggle fullscreen' },
      { keys: ['Alt', 'P'],         label: 'Video picture-in-picture' },
      { keys: ['Space'],            label: 'Scroll down' },
      { keys: ['Shift', 'Space'],   label: 'Scroll up' },
    ],
  },
  {
    title: 'Panels & UI',
    items: [
      { keys: ['Ctrl', 'K'],        label: 'Command palette — any command, page or tab' },
      { keys: ['Ctrl', 'H'],        label: 'History' },
      { keys: ['Ctrl', 'B'],        label: 'Bookmarks' },
      { keys: ['Ctrl', 'J'],        label: 'Downloads' },
      { keys: ['Ctrl', 'Shift', 'A'], label: 'AI Assistant panel' },
      { keys: ['Ctrl', 'Shift', 'K'], label: 'Tab search / switcher' },
      { keys: ['Ctrl', 'Shift', 'T'], label: 'Reopen closed tab' },
      { keys: ['Escape'],           label: 'Close panel / overlay' },
      { keys: ['?'],                label: 'This shortcuts panel' },
    ],
  },
  {
    title: 'Developer',
    items: [
      { keys: ['F12'],              label: 'DevTools (detached)' },
      { keys: ['Ctrl', 'U'],        label: 'View page source' },
    ],
  },
  {
    title: 'Privacy & Security',
    items: [
      { keys: ['Ctrl', 'Shift', 'N'], label: 'New Ghost tab (Tor)' },
      { keys: ['Ctrl', 'Shift', 'Delete'], label: 'Clear cookies now' },
    ],
  },
]

/** Figma "Shortcuts" (2:1448): searchable groups of action → key chord rows. */
export default function ShortcutsPanel() {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const groups = SHORTCUT_GROUPS
    .map(g => ({ ...g, items: g.items.filter(i => !q || `${i.label} ${i.keys.join('+')} ${g.title}`.toLowerCase().includes(q)) }))
    .filter(g => g.items.length)

  return (
    <Panel>
      <PanelHeader title="Shortcuts" icon={<Icon src="sidebar/keyboard" size={18} />} />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search shortcuts…" />
      <PanelBody className="flex flex-col gap-2 pb-2">
        {groups.length === 0 && <EmptyState title="No shortcuts match" hint={`Nothing found for “${query}”.`} />}
        {groups.map(g => (
          <section key={g.title} aria-label={g.title} className="flex flex-col">
            <h3 className="flex h-10 items-center px-3 text-[12px] font-normal uppercase text-text">{g.title}</h3>
            {g.items.map(item => (
              <div key={`${g.title}-${item.label}`} className="flex h-10 items-center gap-2 px-3">
                <span className="min-w-0 flex-1 truncate text-[12px] text-text">{item.label}</span>
                <kbd className="shrink-0 font-mono text-[11px] text-muted">{item.keys.join('+')}</kbd>
              </div>
            ))}
          </section>
        ))}
        <p className="px-3 pt-2 text-[11px] leading-[16px] text-muted">Shortcuts work when focus is in the browser chrome, not inside a web page.</p>
      </PanelBody>
    </Panel>
  )
}
