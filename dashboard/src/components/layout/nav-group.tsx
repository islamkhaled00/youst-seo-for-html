import { Link, useLocation } from '@tanstack/react-router'
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import { Badge } from '@/components/ui/badge'
import { useI18n } from '@/i18n'
import type { NavSection } from '@/lib/nav'

/**
 * One sidebar group.
 *
 * An available section is a real link. An unavailable one is a disabled control carrying an
 * explicit "not available" badge — never a link to a page that pretends to work.
 */
export function NavGroup({ title, items }: { title: string; items: NavSection[] }) {
  const { t } = useI18n()
  const { pathname } = useLocation()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{title}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => {
          const active =
            item.to === '/' ? pathname === '/' : !!item.to && pathname.startsWith(item.to)

          if (!item.available) {
            return (
              <SidebarMenuItem key={item.id}>
                <SidebarMenuButton
                  disabled
                  aria-disabled='true'
                  tooltip={item.labelKey ? t(item.labelKey) + ' · ' + t('nav.notAvailable') : t('nav.notAvailable')}
                  className='opacity-60'
                  data-testid={'nav-unavailable-' + item.id}
                >
                  <item.icon />
                  <span className='truncate'>{t(item.labelKey)}</span>
                  <Badge variant='outline' className='ms-auto px-1 py-0 text-[10px] font-normal'>
                    {t('nav.notAvailable')}
                  </Badge>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          }

          return (
            <SidebarMenuItem key={item.id}>
              <SidebarMenuButton asChild isActive={active} tooltip={t(item.labelKey)}>
                <Link to={item.to as string} data-testid={'nav-' + item.id}>
                  <item.icon />
                  <span className='truncate'>{t(item.labelKey)}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )
        })}
      </SidebarMenu>
    </SidebarGroup>
  )
}
