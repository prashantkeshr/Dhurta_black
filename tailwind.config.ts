import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian:      'rgb(var(--color-obsidian) / <alpha-value>)',
        // Legacy names kept as aliases so existing classes follow the Figma roles
        saffron:       'rgb(var(--color-accent) / <alpha-value>)',
        'saffron-dim': '#9DBB72',
        'saffron-glow':'#D2EAB0',
        cyan:          'rgb(var(--color-secondary) / <alpha-value>)',
        'cyan-dim':    '#6AA89D',
        'cyan-glow':   '#A6D8CF',
        accent:        'rgb(var(--color-accent) / <alpha-value>)',
        'on-accent':   '#0D1015',
        secondary:     'rgb(var(--color-secondary) / <alpha-value>)',
        'secondary-tint': 'rgb(var(--color-secondary-tint) / <alpha-value>)',
        hover:         'rgb(var(--color-hover) / <alpha-value>)',
        success:       'rgb(var(--color-success) / <alpha-value>)',
        warning:       'rgb(var(--color-warning) / <alpha-value>)',
        danger:        'rgb(var(--color-danger) / <alpha-value>)',
        info:          'rgb(var(--color-info) / <alpha-value>)',
        purple:        'rgb(var(--color-purple) / <alpha-value>)',
        neon:          'rgb(var(--color-neon) / <alpha-value>)', // Ghost mode
        vpn:           'rgb(var(--color-vpn) / <alpha-value>)',
        surface:       'rgb(var(--color-surface) / <alpha-value>)',
        'surface-2':   'rgb(var(--color-surface2) / <alpha-value>)',
        'surface-3':   'rgb(var(--color-surface3) / <alpha-value>)',
        border:        'rgb(var(--color-border) / <alpha-value>)',
        muted:         'rgb(var(--color-muted) / <alpha-value>)',
        text:          'rgb(var(--color-text) / <alpha-value>)',
        'text-dim':    'rgb(var(--color-text-dim) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk Variable"', '"Space Grotesk"', '"Inter Variable"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', 'Consolas', 'monospace'],
      },
      keyframes: {
        glitch: {
          '0%, 100%': { transform: 'translate(0)', opacity: '1' },
          '20%': { transform: 'translate(-2px, 1px)', opacity: '0.8' },
          '40%': { transform: 'translate(2px, -1px)', opacity: '0.9' },
          '60%': { transform: 'translate(-1px, 2px)', opacity: '0.85' },
          '80%': { transform: 'translate(1px, -2px)', opacity: '0.95' },
        },
        'saffron-pulse': {
          '0%, 100%': { boxShadow: '0 0 4px #BEDE91' },
          '50%': { boxShadow: '0 0 12px #BEDE91, 0 0 24px #BEDE9155' },
        },
        'cyan-pulse': {
          '0%, 100%': { boxShadow: '0 0 4px #85C8BD' },
          '50%': { boxShadow: '0 0 12px #85C8BD, 0 0 24px #85C8BD55' },
        },
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'panel-in': {
          from: { opacity: '0', transform: 'translateX(-8px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'dl-slide': {
          '0%':   { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(400%)' },
        },
      },
      animation: {
        glitch: 'glitch 0.4s ease-in-out',
        'saffron-pulse': 'saffron-pulse 2s ease-in-out infinite',
        'cyan-pulse': 'cyan-pulse 2s ease-in-out infinite',
        'fade-in': 'fade-in 0.15s ease-out',
        'dl-slide': 'dl-slide 1.2s ease-in-out infinite',
        'panel-in': 'panel-in 0.16s ease-out',
      },
    },
  },
  plugins: [],
} satisfies Config
