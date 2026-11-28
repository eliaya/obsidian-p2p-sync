import { createFileRoute, redirect } from '@tanstack/react-router'
import { ApiError, overviewQuery, queryClient } from '@/lib/api'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'

export const Route = createFileRoute('/_authenticated')({
  // The Access session cookie is HttpOnly, so ask the relay. Other errors fall through to the page's own error state.
  beforeLoad: async ({ location }) => {
    try {
      await queryClient.ensureQueryData(overviewQuery)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401)
        throw redirect({ to: '/sign-in', search: { redirect: location.href } })
      if (e instanceof ApiError && e.code === 'access_not_configured')
        throw redirect({ to: '/sign-in', search: { error: e.code } })
    }
  },
  component: AuthenticatedLayout,
})
