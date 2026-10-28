/** @type {import('tailwindcss').Config} */
module.exports = {
    darkMode: ['class'],
    content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/features/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  // Board/option colors come from data (color_key), so their classes can't be
  // found by scanning source; keep them all. Prefer data-color="<key>" with
  // bg-board / text-board-on, which needs no safelist.
  safelist: [{ pattern: /^(bg|text|border)-board-(plum|tangerine|pine|signal|grape|cobalt|orchid|lemon|indigo|lime)(-on|-mark)?$/ }],
  theme: {
  	extend: {
  		fontFamily: {
  			sans: ['var(--font-ui)'],
  			display: ['var(--font-display)']
  		},
  		// Every color is a token (CSS variable in src/app/globals.css). Use the
  		// semantic names in new code; the shadcn-style names (background, border, …)
  		// only back the base styles in globals.css.
  		colors: {
  			canvas: 'var(--canvas)',
  			surface: {
  				'1': 'var(--surface-1)',
  				'2': 'var(--surface-2)',
  				'3': 'var(--surface-3)',
  				'4': 'var(--surface-4)'
  			},
  			fg: {
  				DEFAULT: 'var(--text)',
  				muted: 'var(--text-muted)',
  				subtle: 'var(--text-subtle)',
  				disabled: 'var(--text-disabled)'
  			},
  			ink: 'var(--ink)',
  			link: { DEFAULT: 'var(--link)', hover: 'var(--link-hover)' },
  			line: {
  				DEFAULT: 'var(--line)',
  				strong: 'var(--line-strong)',
  				hover: 'var(--line-hover)'
  			},
  			brand: {
  				DEFAULT: 'var(--brand)',
  				hover: 'var(--brand-hover)',
  				pressed: 'var(--brand-pressed)',
  				fg: 'var(--brand-fg)'
  			},
  			danger: { DEFAULT: 'var(--danger)', hover: 'var(--danger-hover)', pressed: 'var(--danger-pressed)', fg: 'var(--on-danger)' },
  			success: { DEFAULT: 'var(--success)', fg: 'var(--on-success)' },
  			warning: { DEFAULT: 'var(--warning)', fg: 'var(--on-warning)' },
  			recording: { DEFAULT: 'var(--recording)', fg: 'var(--on-recording)' },
  			focus: 'var(--focus)',
  			// The current board (data-color on an ancestor) and every palette color.
  			board: {
  				DEFAULT: 'var(--board)',
  				on: 'var(--on-board)',
  				mark: 'var(--board-mark)',
  				plum: { DEFAULT: 'var(--board-plum)', on: 'var(--on-board-plum)', mark: 'var(--board-plum-mark)' },
  				tangerine: { DEFAULT: 'var(--board-tangerine)', on: 'var(--on-board-tangerine)', mark: 'var(--board-tangerine-mark)' },
  				pine: { DEFAULT: 'var(--board-pine)', on: 'var(--on-board-pine)', mark: 'var(--board-pine-mark)' },
  				signal: { DEFAULT: 'var(--board-signal)', on: 'var(--on-board-signal)', mark: 'var(--board-signal-mark)' },
  				grape: { DEFAULT: 'var(--board-grape)', on: 'var(--on-board-grape)', mark: 'var(--board-grape-mark)' },
  				cobalt: { DEFAULT: 'var(--board-cobalt)', on: 'var(--on-board-cobalt)', mark: 'var(--board-cobalt-mark)' },
  				orchid: { DEFAULT: 'var(--board-orchid)', on: 'var(--on-board-orchid)', mark: 'var(--board-orchid-mark)' },
  				lemon: { DEFAULT: 'var(--board-lemon)', on: 'var(--on-board-lemon)', mark: 'var(--board-lemon-mark)' },
  				indigo: { DEFAULT: 'var(--board-indigo)', on: 'var(--on-board-indigo)', mark: 'var(--board-indigo-mark)' },
  				lime: { DEFAULT: 'var(--board-lime)', on: 'var(--on-board-lime)', mark: 'var(--board-lime-mark)' },
  			},
  			background: 'var(--background)',
  			foreground: 'var(--foreground)',
  			border: 'var(--border)',
  			input: 'var(--input)',
  			ring: 'var(--ring)',
  			primary: {
  				DEFAULT: 'var(--primary)',
  				foreground: 'var(--primary-foreground)'
  			},
  			secondary: {
  				DEFAULT: 'var(--secondary)',
  				foreground: 'var(--secondary-foreground)'
  			},
  			tertiary: 'var(--text-subtle)',
  			card: {
  				DEFAULT: 'var(--card)',
  				foreground: 'var(--card-foreground)'
  			},
  			popover: {
  				DEFAULT: 'var(--popover)',
  				foreground: 'var(--popover-foreground)'
  			},
  			muted: {
  				DEFAULT: 'var(--muted)',
  				foreground: 'var(--muted-foreground)'
  			},
  			accent: {
  				DEFAULT: 'var(--accent)',
  				foreground: 'var(--accent-foreground)'
  			},
  			destructive: {
  				DEFAULT: 'var(--destructive)',
  				foreground: 'var(--destructive-foreground)'
  			},
  			chart: {
  				'1': 'var(--chart-1)',
  				'2': 'var(--chart-2)',
  				'3': 'var(--chart-3)',
  				'4': 'var(--chart-4)',
  				'5': 'var(--chart-5)'
  			}
  		},
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)',
  			tab: 'var(--radius-tab)',
  			panel: 'var(--radius-panel)',
  			card: 'var(--radius-card)',
  			input: 'var(--radius-input)'
  		},
  		// Hard offset blocks only: lift while dragging, block under menus and popovers.
  		boxShadow: {
  			// Written out (not var(--lift)) so --board-mark resolves on the element,
  			// following its data-color, instead of once on :root.
  			lift: '5px 5px 0 0 var(--board-mark)',
  			block: '4px 4px 0 0 var(--canvas)'
  		},
  		transitionTimingFunction: {
  			snap: 'var(--ease-snap)',
  			pop: 'var(--ease-pop)'
  		},
  		keyframes: {
  			'accordion-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-accordion-content-height)'
  				}
  			},
  			'accordion-up': {
  				from: {
  					height: 'var(--radix-accordion-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			}
  		},
  		animation: {
  			'accordion-down': 'accordion-down 0.2s ease-out',
  			'accordion-up': 'accordion-up 0.2s ease-out'
  		}
  	}
  },
  plugins: [
    require("tailwindcss-animate"),
    require("@tailwindcss/typography"),
    require("@tailwindcss/container-queries"),
  ],
}