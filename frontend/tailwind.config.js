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
  // found by scanning source; keep them all.
  safelist: [{ pattern: /^(bg|text|border)-palette-(gray|brown|orange|yellow|green|teal|blue|indigo|purple|pink|red|slate)(-fg)?$/ }],
  theme: {
  	extend: {
  		fontFamily: {
  			sans: [
  				'var(--font-source-sans-3)'
  			]
  		},
  		// Every color is a token (CSS variable in src/app/globals.css). Use the
  		// semantic names in new code; the shadcn names exist for the ui/ components.
  		colors: {
  			surface: {
  				DEFAULT: 'var(--surface-app)',
  				panel: 'var(--surface-panel)',
  				raised: 'var(--surface-raised)',
  				sunken: 'var(--surface-sunken)',
  				hover: 'var(--surface-hover)',
  				selected: 'var(--surface-selected)'
  			},
  			fg: {
  				DEFAULT: 'var(--fg)',
  				secondary: 'var(--fg-secondary)',
  				muted: 'var(--fg-muted)',
  				inverse: 'var(--fg-inverse)',
  				link: 'var(--fg-link)'
  			},
  			line: {
  				DEFAULT: 'var(--line)',
  				strong: 'var(--line-strong)'
  			},
  			brand: {
  				DEFAULT: 'var(--brand)',
  				hover: 'var(--brand-hover)',
  				fg: 'var(--brand-fg)'
  			},
  			danger: { DEFAULT: 'var(--danger)', fg: 'var(--danger-fg)' },
  			success: { DEFAULT: 'var(--success)', fg: 'var(--success-fg)' },
  			warning: { DEFAULT: 'var(--warning)', fg: 'var(--warning-fg)' },
  			focus: 'var(--focus-ring)',
  			palette: {
  				gray: { DEFAULT: 'var(--palette-gray)', fg: 'var(--palette-gray-fg)' },
  				brown: { DEFAULT: 'var(--palette-brown)', fg: 'var(--palette-brown-fg)' },
  				orange: { DEFAULT: 'var(--palette-orange)', fg: 'var(--palette-orange-fg)' },
  				yellow: { DEFAULT: 'var(--palette-yellow)', fg: 'var(--palette-yellow-fg)' },
  				green: { DEFAULT: 'var(--palette-green)', fg: 'var(--palette-green-fg)' },
  				teal: { DEFAULT: 'var(--palette-teal)', fg: 'var(--palette-teal-fg)' },
  				blue: { DEFAULT: 'var(--palette-blue)', fg: 'var(--palette-blue-fg)' },
  				indigo: { DEFAULT: 'var(--palette-indigo)', fg: 'var(--palette-indigo-fg)' },
  				purple: { DEFAULT: 'var(--palette-purple)', fg: 'var(--palette-purple-fg)' },
  				pink: { DEFAULT: 'var(--palette-pink)', fg: 'var(--palette-pink-fg)' },
  				red: { DEFAULT: 'var(--palette-red)', fg: 'var(--palette-red-fg)' },
  				slate: { DEFAULT: 'var(--palette-slate)', fg: 'var(--palette-slate-fg)' },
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
  			tertiary: 'var(--fg-muted)',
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
  			sm: 'calc(var(--radius) - 4px)'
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