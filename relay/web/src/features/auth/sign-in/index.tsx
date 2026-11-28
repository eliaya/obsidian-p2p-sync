import { getRouteApi } from '@tanstack/react-router'
import { AlertCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { AuthLayout } from '../auth-layout'

const route = getRouteApi('/(auth)/sign-in')

// Only same-origin paths: `redirect` comes from the URL.
const safePath = (p?: string) => (p?.startsWith('/') && !p.startsWith('//') ? p : '/')

export function SignIn() {
  const { t } = useTranslation()
  const { redirect, error } = route.useSearch()
  // A page load, not a fetch: Cloudflare Access shows its one-time PIN login, then the relay sends the browser back.
  const href = `/api/admin/login?${new URLSearchParams({ redirect: safePath(redirect) })}`

  return (
    <AuthLayout>
      <Card className='w-full max-w-sm gap-4 self-center'>
        <CardHeader>
          <CardTitle className='text-lg tracking-tight'>
            {t('login.title')}
          </CardTitle>
          <CardDescription>{t('login.description')}</CardDescription>
        </CardHeader>
        <CardContent className='grid gap-4'>
          {error && (
            <Alert variant='destructive'>
              <AlertCircle />
              <AlertDescription>
                {t(error === 'access_not_configured' ? 'login.notConfigured' : 'login.rejected')}
              </AlertDescription>
            </Alert>
          )}
          <Button asChild>
            <a href={href}>{t('login.submit')}</a>
          </Button>
        </CardContent>
      </Card>
    </AuthLayout>
  )
}
