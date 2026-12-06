import { Body1, Button, Text, Title1, Title3 } from '@fluentui/react-components'
import { SaveRegular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { UnsavedConfigurationGuard } from '../components/UnsavedConfigurationGuard'
import { ErrorState } from '../components/ErrorState'
import { LoadingState } from '../components/LoadingState'
import { MarkdownEditor } from '../components/MarkdownEditor'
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
  const [state, setState] = useState<State>({ status: 'loading' })
  const { t } = useTranslation()

  const load = () => {
    if (!fileId) {
      setState({ status: 'error', message: 'fileId is required' })
      return
    }
    setState({ status: 'loading' })
    void getJson<CustomizeFileResponse>(`/customize/file?id=${encodeURIComponent(fileId)}`)
      .then((file) => setState({ status: 'ready', file, content: file.content, serverContent: file.content }))
      .catch((error: unknown) => setState({ status: 'error', message: error instanceof Error ? error.message : 'Unknown error' }))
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
        if (active) setState({ status: 'ready', file, content: file.content, serverContent: file.content })
      })
      .catch((error: unknown) => {
        if (active) setState({ status: 'error', message: error instanceof Error ? error.message : 'Unknown error' })
      })
    return () => {
      active = false
    }
  }, [fileId])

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
        setState((current) => current.status === 'ready' ? {
          ...current,
          saving: false,
          file: { ...current.file, content: submittedContent, sha: response.sha, exists: true },
          serverContent: submittedContent,
          message: t('customize.savedWithCommit', { commitSha: response.commitSha }),
        } : current)
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? { ...current, saving: false, message: error instanceof Error ? error.message : 'Unknown error' } : current))
  }

  return (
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
        {state.content !== state.serverContent ? <Text role="status">{t('customize.unsavedChanges')}</Text> : null}
        <div className={styles.row}>
          <Title3>{t('customize.rawEditor')}</Title3>
          <Button appearance="primary" icon={<SaveRegular />} onClick={save} disabled={state.saving}>
            {state.saving ? t('actions.saving') : t('actions.save')}
          </Button>
        </div>
        <MarkdownEditor value={state.content} onChange={(content) => setState((current) => current.status === 'ready' ? { ...current, content } : current)} />
      </section>
    </section>
  )
}
