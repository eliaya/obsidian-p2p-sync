import { createFileRoute } from '@tanstack/react-router'
import { SignIn } from '@/features/auth/sign-in'

export const Route = createFileRoute('/(auth)/sign-in')({
  // error: set by /api/admin/login when Access is not set up or its token was refused.
  validateSearch: (s: Record<string, unknown>): { redirect?: string; error?: string } => ({
    ...(typeof s.redirect === 'string' ? { redirect: s.redirect } : {}),
    ...(typeof s.error === 'string' ? { error: s.error } : {}),
  }),
  component: SignIn,
})
