import { Outlet } from '@tanstack/react-router'
import { getCookie } from '@/lib/cookies'
import { cn } from '@/lib/utils'
import { LayoutProvider } from '@/context/layout-provider'
import { SiteProvider } from '@/context/site-provider'
import { PageSearchProvider } from '@/context/page-search-provider'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { AppHeader } from '@/components/layout/app-header'
import { PageSearchPalette } from '@/components/layout/page-search'
import { SkipToMain } from '@/components/skip-to-main'
import { AppFooter } from '@/components/layout/app-footer'

export function AuthenticatedLayout() {
  const defaultOpen = getCookie('sidebar_state') !== 'false'
  return (
    <SiteProvider>
      <PageSearchProvider>
        <LayoutProvider>
          <SidebarProvider defaultOpen={defaultOpen}>
            <SkipToMain />
            <AppSidebar />
            <SidebarInset className={cn('@container/content min-w-0')}>
              <AppHeader />
              <main id='content' className='flex-1 px-3 py-4 sm:px-4 sm:py-6'>
                <div className='@7xl/content:mx-auto @7xl/content:w-full @7xl/content:max-w-7xl'>
                  <Outlet />
                </div>
              </main>
              <AppFooter />
            </SidebarInset>
            <PageSearchPalette />
          </SidebarProvider>
        </LayoutProvider>
      </PageSearchProvider>
    </SiteProvider>
  )
}
