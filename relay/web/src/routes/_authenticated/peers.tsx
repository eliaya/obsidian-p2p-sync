import { createFileRoute } from '@tanstack/react-router'
import { type PeerStatus } from '@/lib/api'
import { Peers } from '@/features/peers'

const STATUSES = ['pending', 'active', 'revoked']

export const Route = createFileRoute('/_authenticated/peers')({
  validateSearch: (s: Record<string, unknown>): { status?: PeerStatus; room?: string } => ({
    ...(typeof s.status === 'string' && STATUSES.includes(s.status) && { status: s.status as PeerStatus }),
    ...(typeof s.room === 'string' && /^[0-9a-f]{64}$/.test(s.room) && { room: s.room }),
  }),
  component: Peers,
})
