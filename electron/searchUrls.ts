/**
 * Where each search engine puts the query. The address bar (main process) and the
 * home page both use this list, so a chosen engine is the one that is used.
 */
export const DEFAULT_ENGINE = 'brave'

const URLS: Record<string, string> = {
  dhurta:     'https://search.dhurta.com/search?q=%s&cat=all',
  brave:      'https://search.brave.com/search?q=%s',
  duckduckgo: 'https://duckduckgo.com/?q=%s',
  startpage:  'https://www.startpage.com/search?q=%s',
  qwant:      'https://www.qwant.com/?q=%s',
  ecosia:     'https://www.ecosia.org/search?q=%s',
  google:     'https://www.google.com/search?q=%s',
  bing:       'https://www.bing.com/search?q=%s',
  yahoo:      'https://search.yahoo.com/search?p=%s',
}

export function searchUrl(engine: string | null | undefined, query: string, custom?: string | null): string {
  const template = (engine === 'custom' && custom?.includes('%s') ? custom : URLS[engine ?? '']) ?? URLS[DEFAULT_ENGINE]
  return template.replace('%s', () => encodeURIComponent(query))
}
