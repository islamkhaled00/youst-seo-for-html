import { Outlet, useLocation } from '@tanstack/react-router'
import { getCookie } from '@/lib/cookies'
import { cn } from '@/lib/utils'
import { LayoutProvider } from '@/context/layout-provider'
import { SiteProvider } from '@/context/site-provider'
import { PageSearchProvider } from '@/context/page-search-provider'
import { useStudioFocus } from '@/stores/studio-focus'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { AppHeader } from '@/components/layout/app-header'
import { PageSearchPalette } from '@/components/layout/page-search'
import { SkipToMain } from '@/components/skip-to-main'
import { AppFooter } from '@/components/layout/app-footer'

export function AuthenticatedLayout() {
  const defaultOpen = getCookie('sidebar_state') !== 'false'
  const { pathname } = useLocation()
  // The studio is a full-height workspace: its document scrolls inside the shell, so the shared
  // padded content column would give it two scrollbars. Focus mode additionally hides the nav —
  // the studio screen switches it, and leaving the screen turns it back off.
  const studio = pathname.startsWith('/studio/')
  const focus = useStudioFocus((s) => s.active)
  return (
    <SiteProvider>
      <PageSearchProvider>
        <LayoutProvider>
          <SidebarProvider defaultOpen={defaultOpen}>
            <SkipToMain />
            {focus ? null : <AppSidebar />}
            <SidebarInset className={cn('@container/content min-w-0', studio && 'h-svh overflow-hidden md:h-[calc(100svh-1rem)]')}>
              <AppHeader />
              {studio ? (
                <main id='content' className='flex min-h-0 flex-1 overflow-hidden'>
                  <Outlet />
                </main>
              ) : (
                <main id='content' className='flex-1 px-3 py-4 sm:px-4 sm:py-6'>
                  <div className='@7xl/content:mx-auto @7xl/content:w-full @7xl/content:max-w-7xl'>
                    <Outlet />
                  </div>
                </main>
              )}
              {focus ? null : <AppFooter />}
            </SidebarInset>
            <PageSearchPalette />
          </SidebarProvider>
        </LayoutProvider>
      </PageSearchProvider>
    </SiteProvider>
  )
}
