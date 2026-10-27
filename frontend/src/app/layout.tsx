'use client'

import './globals.css'
import { AppShell } from '@/components/shell/AppShell'
import { AreaRouter } from '@/components/shell/AreaRouter'
import { I18nProvider } from '@/i18n/I18nProvider'
import { MotionConfig } from 'framer-motion'
import { Toaster } from 'sonner'
import "sonner/dist/styles.css"
import { useEffect } from 'react'

// export { metadata } from './metadata'

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // Disable context menu in production
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') {
      const handleContextMenu = (e: MouseEvent) => e.preventDefault();
      document.addEventListener('contextmenu', handleContextMenu);
      return () => document.removeEventListener('contextmenu', handleContextMenu);
    }
  }, []);

  return (
    <html lang="en" data-theme="dark">
      <body className="font-sans antialiased">
        <MotionConfig reducedMotion="user">
        <I18nProvider>
          <AppShell>
            <AreaRouter>{children}</AreaRouter>
          </AppShell>
        </I18nProvider>
        </MotionConfig>

        <Toaster position="bottom-center" closeButton />
      </body>
    </html>
  )
}
