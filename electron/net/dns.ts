import { app } from 'electron'

/** DNS-over-HTTPS. Strict: with a provider chosen, names are never looked up in
 *  the open, even when the provider can't be reached. '' goes back to system DNS. */
export function applyDnsProvider(url: string): void {
  app.configureHostResolver(url.startsWith('https://')
    ? { secureDnsMode: 'secure', secureDnsServers: [url] }
    : { secureDnsMode: 'automatic', secureDnsServers: [] })
}
