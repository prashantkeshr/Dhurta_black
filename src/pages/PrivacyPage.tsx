import React from 'react'
import Icon from '../components/ui/Icon'

// Token-based typography for the policy document
const C = {
  content: 'mx-auto max-w-[740px] px-8 py-10',
  h2: 'font-display text-[24px] font-medium text-text',
  tagline: 'mt-1 text-[14px] text-text-dim',
  updated: 'mb-8 mt-2 font-mono text-[11px] text-muted',
  highlight: 'mb-8 rounded-[10px] bg-accent/10 px-4 py-3 text-[14px] leading-relaxed text-text ring-[0.5px] ring-accent/25 [&_strong]:text-accent',
  section: 'mb-7',
  h3: 'mb-2 border-b-[0.5px] border-border pb-1.5 text-[14px] font-medium text-text',
  p: 'mb-2.5 text-[13.5px] leading-[1.75] text-text-dim',
  ul: 'mb-2.5 list-disc pl-5 text-[13.5px] leading-[1.75] text-text-dim marker:text-accent [&_strong]:font-medium [&_strong]:text-text',
  li: 'mb-1',
  link: 'text-accent hover:underline',
}

export default function PrivacyPage() {
  return (
    <div className="h-full overflow-y-auto bg-obsidian pb-20 text-text">
      <header className="border-b-[0.5px] border-border bg-surface">
        <div className="mx-auto flex max-w-[740px] items-center gap-3 px-8 py-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/15 text-accent">
            <Icon src="sidebar/shield" size={18} />
          </span>
          <div>
            <p className="font-display text-[16px] font-medium leading-tight text-text">Privacy Policy</p>
            <p className="mt-0.5 font-mono text-[11px] text-muted">Dhurta.inc</p>
          </div>
        </div>
      </header>

      <div className={C.content}>
        <h2 className={C.h2}>Privacy Policy</h2>
        <p className={C.tagline}>Dhurta is built on a single principle: your browsing is yours alone.</p>
        <p className={C.updated}>Last updated: October 2026 &nbsp;·&nbsp; Applies to Dhurta Browser v1.0 and later</p>

        <div className={C.highlight}>
          <strong>Summary:</strong> Dhurta Browser collects no personal data, sends no telemetry, and stores everything locally on your device. We have nothing to sell or share.
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>1. Information We Do Not Collect</h3>
          <p className={C.p}>Dhurta Browser does not collect, transmit, or store any of the following:</p>
          <ul className={C.ul}>
            <li className={C.li}>Browsing history or visited URLs</li>
            <li className={C.li}>Search queries</li>
            <li className={C.li}>Passwords, credentials, or form data</li>
            <li className={C.li}>Device identifiers or IP addresses</li>
            <li className={C.li}>Crash reports or diagnostic telemetry</li>
            <li className={C.li}>Usage analytics or behavioural metrics</li>
            <li className={C.li}>Location data</li>
          </ul>
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>2. Local Storage Only</h3>
          <p className={C.p}>All data created while using Dhurta — bookmarks, history, settings, cookies, cached pages, and session data — is stored exclusively on your local device. Browsing history, saved tabs and the sites in your data usage are encrypted there. Dhurta.inc has no access to this data, and it is never transmitted to our servers or any third party.</p>
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>3. Built-In Privacy Features</h3>
          <p className={C.p}>Dhurta includes several privacy-enhancing features by default:</p>
          <ul className={C.ul}>
            <li className={C.li}><strong>Ad &amp; tracker blocking</strong> — network-level blocking of known tracking domains</li>
            <li className={C.li}><strong>Fingerprint spoofing</strong> — randomises hardware and browser fingerprints to prevent cross-site tracking</li>
            <li className={C.li}><strong>WebRTC leak protection</strong> — prevents exposure of your real IP address through WebRTC</li>
            <li className={C.li}><strong>Ghost Mode</strong> — enhanced private browsing that leaves no local trace</li>
            <li className={C.li}><strong>Tor routing</strong> — optional anonymous routing through the Tor network</li>
            <li className={C.li}><strong>HTTPS enforcement</strong> — upgrades connections to HTTPS where available</li>
          </ul>
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>4. Network Requests</h3>
          <p className={C.p}>When you browse the web, your browser communicates with the websites you visit. This is inherent to how the internet works. Dhurta does not intercept, log, or forward these communications. The content of your browsing sessions is never seen by Dhurta.inc.</p>
          <p className={C.p}>Dhurta may check for software updates by contacting our update server. This check includes your current version number and operating system, but no personally identifiable information.</p>
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>5. Third-Party Services</h3>
          <p className={C.p}>Dhurta does not bundle or enable any third-party analytics, advertising, or data-collection services. When you use a website or web service through Dhurta, that website's own privacy policy applies to your interaction with it.</p>
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>6. Children's Privacy</h3>
          <p className={C.p}>Dhurta Browser is not directed at children under the age of 13. We do not knowingly collect personal information from children. Because Dhurta does not collect any personal data at all, this standard is met by default.</p>
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>7. Changes to This Policy</h3>
          <p className={C.p}>If we make material changes to this privacy policy, we will update the date at the top of this page. Your continued use of Dhurta after changes are posted constitutes acceptance of the updated policy.</p>
        </div>

        <div className={C.section}>
          <h3 className={C.h3}>8. Contact</h3>
          <p className={C.p}>Questions about this privacy policy can be directed to:<br/>
            <a href="mailto:contact@dhurta.org" className={C.link}>contact@dhurta.org</a>
            &nbsp;·&nbsp;
            <a href="https://dhurta.com" className={C.link}>dhurta.com</a>
          </p>
        </div>
      </div>
    </div>
  )
}
