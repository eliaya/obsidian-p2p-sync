import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLayout } from '@/context/layout-provider'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { AppTitle } from './app-title'
import { navItems } from './data/sidebar-data'
import { NavGroup } from './nav-group'

export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader>
        <AppTitle />
      </SidebarHeader>
      <SidebarContent>
        <NavGroup items={navItems} />
      </SidebarContent>
      <SidebarFooter>
        <SignOut />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

function SignOut() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton tooltip={t('logout.button')} onClick={() => setOpen(true)}>
          <LogOut />
          <span>{t('logout.button')}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('logout.title')}
        desc={t('logout.description')}
        confirmText={t('logout.confirm')}
        // A page load, not a fetch: the relay hands over to the Cloudflare Access logout.
        handleConfirm={() => window.location.assign('/api/admin/logout')}
      />
    </SidebarMenu>
  )
}
