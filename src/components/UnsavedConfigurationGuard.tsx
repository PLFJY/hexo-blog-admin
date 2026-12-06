import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from '@fluentui/react-components'
import { useCallback, useEffect } from 'react'
import { useBeforeUnload, useBlocker } from 'react-router'
import { useTranslation } from 'react-i18next'

export function UnsavedConfigurationGuard({ dirty, saving }: { dirty: boolean; saving: boolean }) {
  const { t } = useTranslation()
  const blocker = useBlocker(dirty || saving)
  useEffect(() => {
    if (blocker.state === 'blocked' && !dirty && !saving) blocker.proceed()
  }, [blocker, dirty, saving])
  useBeforeUnload(useCallback((event) => {
    if (!dirty && !saving) return
    event.preventDefault()
    event.returnValue = ''
  }, [dirty, saving]))

  return (
    <Dialog open={blocker.state === 'blocked'} onOpenChange={(_, data) => { if (!data.open && blocker.state === 'blocked') blocker.reset() }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('customize.leaveTitle')}</DialogTitle>
          <DialogContent>{t(saving ? 'customize.leaveSaving' : 'customize.leaveDescription')}</DialogContent>
          <DialogActions>
            <Button onClick={() => { if (blocker.state === 'blocked') blocker.reset() }}>{t('customize.keepEditing')}</Button>
            <Button appearance="primary" disabled={saving} onClick={() => { if (blocker.state === 'blocked') blocker.proceed() }}>{t('customize.discardAndLeave')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
