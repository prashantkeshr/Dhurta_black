/** Encrypted DNS choices. Settings and Omni share them; the choice is saved as doh_provider and doh_url. */
export const DNS_PROVIDERS = [
  { value: 'off',        label: 'System DNS (off)',  url: '' },
  { value: 'cloudflare', label: 'Cloudflare 1.1.1.1', url: 'https://cloudflare-dns.com/dns-query' },
  { value: 'google',     label: 'Google 8.8.8.8',     url: 'https://dns.google/dns-query' },
  { value: 'quad9',      label: 'Quad9',              url: 'https://dns.quad9.net/dns-query' },
  { value: 'nextdns',    label: 'NextDNS',            url: 'https://dns.nextdns.io/dns-query' },
]
