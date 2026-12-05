import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Select,
  makeStyles,
  tokens,
} from '@fluentui/react-components'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isSafeMarkdownLinkUrl } from '../lib/markdownSanitizer'

export type MarkdownStructureKind = 'heading' | 'link' | 'table' | 'codeBlock'
export type MarkdownStructureValues = {
  heading: { level: number }
  link: { text: string; url: string }
  table: { rows: number; columns: number }
  codeBlock: { language: string }
}

const useStyles = makeStyles({
  surface: { width: 'min(440px, calc(100vw - 24px))', maxWidth: 'min(440px, calc(100vw - 24px))' },
  content: { display: 'grid', gap: tokens.spacingVerticalM },
  fields: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: tokens.spacingHorizontalM },
})

const languages = ['text', 'bash', 'c', 'css', 'html', 'javascript', 'json', 'jsx', 'markdown', 'python', 'rust', 'tsx', 'typescript', 'yaml']

export function MarkdownStructureDialog({
  open,
  kind,
  initialText,
  initialUrl,
  validationMessage,
  onClose,
  onConfirm,
}: {
  open: boolean
  kind: MarkdownStructureKind | null
  initialText: string
  initialUrl: string
  validationMessage?: string
  onClose: () => void
  onConfirm: <K extends MarkdownStructureKind>(kind: K, values: MarkdownStructureValues[K]) => void
}) {
  const { t } = useTranslation()
  const styles = useStyles()
  const [headingLevel, setHeadingLevel] = useState('1')
  const [linkText, setLinkText] = useState(initialText)
  const [linkUrl, setLinkUrl] = useState(initialUrl)
  const [rows, setRows] = useState('3')
  const [columns, setColumns] = useState('3')
  const [language, setLanguage] = useState('text')

  if (!kind) return null
  const title = kind === 'heading' ? t('editor.heading')
    : kind === 'link' ? t('editor.link')
      : kind === 'table' ? t('editor.table') : t('editor.codeBlock')
  const count = (value: string) => Math.max(1, Math.min(12, Number.parseInt(value, 10) || 1))
  const linkUrlSafe = isSafeMarkdownLinkUrl(linkUrl)

  return (
    <Dialog open={open} onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent className={styles.content}>
            {validationMessage ? <span role="alert">{validationMessage}</span> : null}
            {kind === 'heading' ? (
              <Field label={t('editor.headingLevel')}>
                <Select value={headingLevel} onChange={(_, data) => setHeadingLevel(data.value)}>
                  <option value="0">{t('editor.normalText')}</option>
                  {[1, 2, 3, 4, 5, 6].map((level) => <option key={level} value={String(level)}>{t('editor.headingNumber', { level })}</option>)}
                </Select>
              </Field>
            ) : null}
            {kind === 'link' ? <>
              <Field label={t('editor.linkText')}>
                <Input autoFocus value={linkText} onChange={(_, data) => setLinkText(data.value)} />
              </Field>
              <Field label={t('editor.linkUrl')}>
                <Input value={linkUrl} onChange={(_, data) => setLinkUrl(data.value)} aria-invalid={!linkUrlSafe} />
                {!linkUrlSafe && linkUrl.trim() ? <span role="alert">{t('editor.unsafeLinkUrl')}</span> : null}
              </Field>
            </> : null}
            {kind === 'table' ? <div className={styles.fields}>
              <Field label={t('editor.tableRows')}>
                <Input type="number" min={1} max={12} value={rows} onChange={(_, data) => setRows(data.value)} />
              </Field>
              <Field label={t('editor.tableColumns')}>
                <Input type="number" min={1} max={12} value={columns} onChange={(_, data) => setColumns(data.value)} />
              </Field>
            </div> : null}
            {kind === 'codeBlock' ? <Field label={t('editor.codeLanguage')}>
              <Select value={language} onChange={(_, data) => setLanguage(data.value)}>
                {languages.map((item) => <option key={item} value={item}>{item}</option>)}
              </Select>
            </Field> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('actions.cancel')}</Button>
            <Button appearance="primary" disabled={kind === 'link' && (!linkText.trim() || !linkUrl.trim() || !linkUrlSafe)} onClick={() => {
              if (kind === 'heading') onConfirm(kind, { level: Number(headingLevel) })
              else if (kind === 'link') onConfirm(kind, { text: linkText, url: linkUrl })
              else if (kind === 'table') onConfirm(kind, { rows: count(rows), columns: count(columns) })
              else onConfirm(kind, { language })
            }}>{t('actions.insert')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
