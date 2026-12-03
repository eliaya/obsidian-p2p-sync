import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Clock, DoorOpen, Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api, queryClient, type Room, roomsQuery } from '@/lib/api'
import { formatBytes, formatDateTime, formatNumber, formatRelative } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Page } from '@/components/layout/page'
import { EmptyState, ErrorState, LoadingRows } from '@/components/states'
import { KindBadge, roomLabel } from './parts'

export function Rooms() {
  const { t } = useTranslation()
  const q = useQuery(roomsQuery)
  const [renaming, setRenaming] = useState<Room>()

  return (
    <Page titleKey='nav.rooms' description={t('rooms.description')}>
      {q.isPending ? (
        <LoadingRows />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState icon={DoorOpen} title={t('rooms.empty.title')}>
          {t('rooms.empty.body')}
        </EmptyState>
      ) : (
        <div className='overflow-hidden rounded-md border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('room.col.name')}</TableHead>
                <TableHead className='hidden sm:table-cell'>{t('room.col.kind')}</TableHead>
                <TableHead>{t('room.col.devices')}</TableHead>
                <TableHead className='hidden md:table-cell'>{t('peer.col.online')}</TableHead>
                <TableHead className='hidden text-end md:table-cell'>{t('room.col.mailbox')}</TableHead>
                <TableHead className='hidden lg:table-cell'>{t('room.col.lastSeen')}</TableHead>
                <TableHead>
                  <span className='sr-only'>{t('peer.col.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((r) => {
                const name = roomLabel(t, r)
                return (
                  <TableRow key={r.id}>
                    <TableCell className='max-w-40 sm:max-w-56'>
                      <Link
                        to='/peers'
                        search={{ room: r.id }}
                        className={cn('block truncate underline-offset-4 hover:underline', r.name ? 'font-medium' : 'text-muted-foreground')}
                        title={name}
                      >
                        {name}
                      </Link>
                      {/* Phones drop the kind column; the badge moves under the name. */}
                      <span className='mt-1 block sm:hidden'>
                        <KindBadge kind={r.kind} />
                      </span>
                    </TableCell>
                    <TableCell className='hidden sm:table-cell'>
                      <KindBadge kind={r.kind} />
                    </TableCell>
                    <TableCell className='whitespace-normal'>
                      <div className='flex flex-col items-start gap-0.5 text-sm'>
                        <span className='tabular-nums'>{t('room.devices.active', { count: r.peers.active })}</span>
                        {r.peers.pending > 0 && (
                          <Link
                            to='/peers'
                            search={{ room: r.id, status: 'pending' }}
                            className='inline-flex items-center gap-1 font-medium text-amber-600 underline-offset-4 hover:underline dark:text-amber-400'
                          >
                            <Clock className='size-3.5' aria-hidden />
                            {t('room.devices.pending', { count: r.peers.pending })}
                          </Link>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className='hidden tabular-nums md:table-cell'>{formatNumber(r.peers.online)}</TableCell>
                    <TableCell
                      className='hidden text-end tabular-nums md:table-cell'
                      title={t('overview.mailboxHint', { count: r.mailbox.bundles, n: formatNumber(r.mailbox.bundles) })}
                    >
                      {formatBytes(r.mailbox.bytes)}
                    </TableCell>
                    <TableCell className='hidden lg:table-cell'>
                      <time dateTime={new Date(r.lastSeen).toISOString()} title={formatDateTime(r.lastSeen)}>
                        {formatRelative(r.lastSeen)}
                      </time>
                    </TableCell>
                    <TableCell>
                      <div className='flex items-center justify-end gap-1'>
                        {/* Phones open a room's devices from its name. */}
                        <Button variant='ghost' size='sm' className='hidden sm:inline-flex' asChild>
                          <Link to='/peers' search={{ room: r.id }}>
                            {t('room.action.devices')}
                          </Link>
                        </Button>
                        <Button
                          variant='ghost'
                          size='icon'
                          className='size-8'
                          aria-label={t('room.action.renameFor', { name })}
                          title={t('room.action.rename')}
                          onClick={() => setRenaming(r)}
                        >
                          <Pencil />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <RenameDialog room={renaming} onClose={() => setRenaming(undefined)} />
    </Page>
  )
}

function RenameDialog({ room, onClose }: { room?: Room; onClose: () => void }) {
  const { t } = useTranslation()
  const [value, setValue] = useState('')
  useEffect(() => setValue(room?.name ?? ''), [room])
  const m = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api(`/api/admin/rooms/${id}`, { method: 'PATCH', body: { name } }),
    onSuccess: (_, { name }) => {
      toast.success(name ? t('room.done.rename', { name }) : t('room.done.reset'))
      onClose()
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: ['rooms'] }),
        queryClient.invalidateQueries({ queryKey: ['peers'] }),
      ])
    },
  })
  return (
    <Dialog open={!!room} onOpenChange={(o) => !o && !m.isPending && onClose()}>
      <DialogContent>
        <form
          className='grid gap-4'
          onSubmit={(e) => {
            e.preventDefault()
            if (room) m.mutate({ id: room.id, name: value.trim() })
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('room.rename.title')}</DialogTitle>
            <DialogDescription>
              {t(room?.namedBy === 'admin' ? 'room.rename.descriptionAdmin' : 'room.rename.description')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-2'>
            <Label htmlFor='room-name'>{t('room.col.name')}</Label>
            <Input
              id='room-name'
              value={value}
              maxLength={64}
              autoFocus
              placeholder={t('room.rename.placeholder')}
              aria-describedby='room-name-count'
              onChange={(e) => setValue(e.target.value)}
            />
            <p id='room-name-count' className='text-end text-xs text-muted-foreground'>
              {t('common.charCount', { count: value.length, max: 64 })}
            </p>
          </div>
          <DialogFooter>
            <Button type='button' variant='outline' onClick={onClose} disabled={m.isPending}>
              {t('common.cancel')}
            </Button>
            <Button type='submit' disabled={m.isPending}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
