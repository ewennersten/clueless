'use client'

import './globals.css'
import { AppShell } from '@/components/shell/AppShell'
import { AreaRouter } from '@/components/shell/AreaRouter'
import { I18nProvider } from '@/i18n/I18nProvider'
import { MotionConfig } from 'framer-motion'
import { Toaster } from 'sonner'
import "sonner/dist/styles.css"
import { useEffect } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { OllamaDownloadProvider } from '@/contexts/OllamaDownloadContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { DownloadProgressToastProvider } from '@/components/shared/DownloadProgressToast'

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
          <ConfigProvider>
            <OllamaDownloadProvider>
              <TooltipProvider>
                {/* Download progress toast provider - listens for background downloads */}
                <DownloadProgressToastProvider />

                <AppShell>
                  <AreaRouter>{children}</AreaRouter>
                </AppShell>
              </TooltipProvider>
            </OllamaDownloadProvider>
          </ConfigProvider>
        </I18nProvider>
        </MotionConfig>

        <Toaster position="bottom-center" closeButton />
      </body>
    </html>
  )
}
