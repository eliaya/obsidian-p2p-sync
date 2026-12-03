import { CircleHelp, FolderSync, Library } from 'lucide-react'
import { type TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { type RoomKind } from '@/lib/api'
import { Badge } from '@/components/ui/badge'

export const KIND_ICON: Record<RoomKind | 'unknown', React.ComponentType<{ className?: string }>> = {
  vault: Library,
  share: FolderSync,
  unknown: CircleHelp,
}

/** How a room is named: what its devices or the admin called it, else its kind, else its short id. */
export function roomLabel(t: TFunction, r: { kind: RoomKind | null; name: string | null; room: string }) {
  if (r.name) return r.name
  if (r.kind === 'vault') return t('room.kind.vault')
  if (r.kind === 'share') return t('room.unnamedShare')
  return t('room.unknown', { room: r.room })
}

export function KindBadge({ kind }: { kind: RoomKind | null }) {
  const { t } = useTranslation()
  const Icon = KIND_ICON[kind ?? 'unknown']
  return (
    <Badge variant='outline' className={kind ? undefined : 'text-muted-foreground'}>
      <Icon aria-hidden />
      {t(`room.kind.${kind ?? 'unknown'}`)}
    </Badge>
  )
}

/** Icon and name on one line, for tables and dialogs; the kind is spelled out for screen readers. */
export function RoomName({ kind, name, room }: { kind: RoomKind | null; name: string | null; room: string }) {
  const { t } = useTranslation()
  const Icon = KIND_ICON[kind ?? 'unknown']
  const label = roomLabel(t, { kind, name, room })
  return (
    <span className='inline-flex max-w-full min-w-0 items-center gap-1.5'>
      <Icon className='size-4 shrink-0 text-muted-foreground' aria-hidden />
      <span className='sr-only'>{t(`room.kind.${kind ?? 'unknown'}`)}: </span>
      <span className='truncate' title={label}>
        {label}
      </span>
    </span>
  )
}
