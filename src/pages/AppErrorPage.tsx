import { Button, Text, Title2, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowClockwiseRegular, ArrowDownloadRegular } from '@fluentui/react-icons'
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { isRouteErrorResponse, useRevalidator, useRouteError } from 'react-router'
import { downloadEditorRecoveryDocuments } from '../lib/editorRecovery'
import { flushHotUpdateRecoverySnapshots, getHotUpdateRecoveryStatus, subscribeHotUpdateRecovery } from '../lib/hotUpdateRecovery'

const emptyRecoveryStatus = { pending: false, snapshotStored: true, documents: [] as string[] }

const useStyles = makeStyles({
  root: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: tokens.spacingHorizontalXXL,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
  },
  panel: {
    width: 'min(520px, 100%)',
    display: 'grid',
    gap: tokens.spacingVerticalM,
    padding: tokens.spacingHorizontalXXL,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    boxShadow: tokens.shadow16,
  },
})

function getErrorMessage(error: unknown) {
  if (isRouteErrorResponse(error)) {
    return `${error.status} ${error.statusText}`
  }

  if (error instanceof Error) {
    return error.message
  }

  return undefined
}

export function AppErrorPage() {
  const styles = useStyles()
  const error = useRouteError()
  const { t } = useTranslation()
  const revalidator = useRevalidator()
  const recovery = useSyncExternalStore(subscribeHotUpdateRecovery, getHotUpdateRecoveryStatus, () => emptyRecoveryStatus)
  const message = getErrorMessage(error)

  return (
    <main className={styles.root}>
      <section className={styles.panel}>
        <Title2>{t('states.error')}</Title2>
        {message ? <Text>{message}</Text> : null}
        {recovery.pending ? <Text>{recovery.snapshotStored ? t('states.updatedApp') : t('states.recoverySaveFailed')}</Text> : null}
        <Button appearance="primary" icon={<ArrowClockwiseRegular />} onClick={() => {
          if (recovery.pending) {
            if (flushHotUpdateRecoverySnapshots()) window.location.reload()
          } else {
            revalidator.revalidate()
          }
        }}>
          {recovery.pending ? t('actions.refresh') : t('actions.retry')}
        </Button>
        {recovery.pending && !recovery.snapshotStored && recovery.documents.length > 0 ? (
          <Button
            icon={<ArrowDownloadRegular />}
            onClick={() => downloadEditorRecoveryDocuments(recovery.documents)}
          >
            {t('actions.downloadRecovery')}
          </Button>
        ) : null}
      </section>
    </main>
  )
}
