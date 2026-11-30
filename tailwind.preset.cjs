// Tailwind preset that maps the Listing Studio tokens (tokens.css) to utility classes.
// Load tokens.css globally, then: presets: [require('./design-handoff/tokens/tailwind.preset.js')]
module.exports = {
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)', 'bg-2': 'var(--bg-2)', card: 'var(--card)',
        ink: 'var(--ink)', muted: 'var(--muted)', line: 'var(--line)', hair: 'var(--hair)',
        accent: { DEFAULT: 'var(--accent)', text: 'var(--accent-text)', soft: 'var(--accent-soft)', on: 'var(--on-accent)' },
        ok: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
        warn: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
        info: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
        danger: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
        live: 'var(--live-dot)',
        // App-only: log consoles stay dark in both themes (fixed values, not theme tokens).
        terminal: { bg: '#18181B', fg: '#F7F3EC', ok: '#6EE7B7', live: '#34D399', err: '#FB7185' },
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      // App-only additions, not yet in design-handoff/tokens/tailwind.preset.js (pending design-owner sign-off):
      //   spacing 4.5 (18px) and boxShadow hard-xs (1px hard shadow on chips, icon badges, small buttons).
      // tests/unit/tailwind-classes.test.ts fails if a component uses a class this preset cannot generate.
      spacing: { 4.5: '1.125rem' },
      borderWidth: { DEFAULT: '2px', chip: '1.5px' },
      borderRadius: { card: '14px', control: '10px', sm: '8px' },
      boxShadow: {
        'hard-xs': '1px 1px 0 var(--shadow)',
        'hard-sm': '2px 2px 0 var(--shadow)',
        'hard-md': '3px 3px 0 var(--shadow)',
        'hard-lg': '5px 5px 0 var(--shadow)',
        'hard-accent': '3px 3px 0 var(--accent)',
      },
    },
  },
};
