import { readPageCache, writePageCache, reconcileData } from '../lib/pageCache'
import { getUserFacingErrorMessage } from '../lib/errorMessage'
import { Body1, Button, Text, Title1 } from '@fluentui/react-components'
import { SaveRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { UnsavedConfigurationGuard } from '../components/UnsavedConfigurationGuard'
import { ErrorState } from '../components/ErrorState'
import { ContentPresence } from '../components/ContentPresence'
import { LoadingState } from '../components/LoadingState'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { PendingIcon } from '../components/PendingIcon'
import { getJson, sendJson } from '../lib/apiClient'
import type { CustomizeFileResponse, CustomizeSaveResponse } from '../shared/customizeTypes'
import { usePageStyles } from './pageStyles'
import { BackToCustomizeButton } from './customizeShared'

type State =
  | { status: 'loading' }
  | { status: 'ready'; file: CustomizeFileResponse; content: string; serverContent: string; saving?: boolean; message?: string }
  | { status: 'error'; message: string }

export function CustomizeFileEditorPage() {
  const styles = usePageStyles()
  const params = useParams()
  const fileId = params.fileId ?? ''
  const [state, setState] = useState<State>(() => readPageCache<State>(`customize-file:${fileId}`) ?? { status: 'loading' })
  const { t } = useTranslation()

  const accept = useCallback((file: CustomizeFileResponse) => {
    const next: State = { status: 'ready', file, content: file.content, serverContent: file.content }
    writePageCache(`customize-file:${fileId}`, next)
    setState(current => current.status === 'ready' && JSON.stringify(current.content) !== JSON.stringify(current.serverContent) ? current : reconcileData(current, next))
  }, [fileId])

  const load = () => {
    if (!fileId) {
      setState({ status: 'error', message: 'fileId is required' })
      return
    }
    setState({ status: 'loading' })
    void getJson<CustomizeFileResponse>(`/customize/file?id=${encodeURIComponent(fileId)}`)
      .then(accept)
      .catch((error: unknown) => setState(current => current.status === 'ready' ? { ...current, message: getUserFacingErrorMessage(error) } : { status: 'error', message: getUserFacingErrorMessage(error) }))
  }

  useEffect(() => {
    let active = true
    if (!fileId) {
      setTimeout(() => {
        if (active) setState({ status: 'error', message: 'fileId is required' })
      }, 0)
      return () => {
        active = false
      }
    }
    void getJson<CustomizeFileResponse>(`/customize/file?id=${encodeURIComponent(fileId)}`)
      .then((file) => {
        if (active) accept(file)
      })
      .catch((error: unknown) => {
        if (active) setState(current => current.status === 'ready' ? { ...current, message: getUserFacingErrorMessage(error) } : { status: 'error', message: getUserFacingErrorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [fileId, accept])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={load} />

  const save = () => {
    const submittedContent = state.content
    setState((current) => current.status === 'ready' ? { ...current, saving: true, message: undefined } : current)
    void sendJson<CustomizeSaveResponse>('/customize/file', 'PUT', {
      id: fileId,
      content: submittedContent,
      expectedSha: state.file.sha ?? null,
    })
      .then((response) => {
        writePageCache(`customize-file:${fileId}`, { status: 'ready', file: { ...state.file, content: submittedContent, sha: response.sha, exists: true }, content: submittedContent, serverContent: submittedContent })
        setState((current) => current.status === 'ready' ? {
          ...current,
          saving: false,
          file: { ...current.file, content: submittedContent, sha: response.sha, exists: true },
          serverContent: submittedContent,
          message: t('customize.savedWithCommit', { commitSha: response.commitSha }),
        } : current)
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? { ...current, saving: false, message: getUserFacingErrorMessage(error) } : current))
  }

  return (
    <ContentPresence>
    <section className={styles.page}>
      <UnsavedConfigurationGuard dirty={state.content !== state.serverContent} saving={Boolean(state.saving)} />
      <header className={styles.header}>
        <div>
          <BackToCustomizeButton adapterId={state.file.file.adapterId} />
        </div>
        <Title1>{state.file.file.label}</Title1>
        <Body1>{state.file.file.path}</Body1>
      </header>

      {state.message ? (
        <section className={styles.card}>
          <Text>{state.message}</Text>
        </section>
      ) : null}
      <section className={styles.card}>
        <div className={styles.stickyActionRow}>
          {state.saving ? <Text role="status">{t('actions.saving')}</Text> : state.content !== state.serverContent ? <Text role="status">{t('customize.unsavedChanges')}</Text> : null}
          <Button appearance="primary" icon={<PendingIcon pending={Boolean(state.saving)}><SaveRegular /></PendingIcon>} onClick={save} disabled={state.saving}>
            {t('actions.save')}
          </Button>
        </div>
        <MarkdownEditor value={state.content} onChange={(content) => setState((current) => current.status === 'ready' ? { ...current, content } : current)} />
      </section>
    </section>
    </ContentPresence>
  )
}
