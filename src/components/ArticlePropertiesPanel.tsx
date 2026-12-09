import { Button, Checkbox, Field, Input, Tag, TagGroup, TagPicker, TagPickerControl, TagPickerGroup, TagPickerInput, TagPickerList, TagPickerOption, Text, Textarea, makeStyles, tokens } from '@fluentui/react-components'
import { ClockRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readFrontMatterProperties, setFrontMatterProperty, type FrontMatterPropertyEdit, type FrontMatterPropertyKey } from '../shared/frontMatter'

type PropertyKey = FrontMatterPropertyKey
type PropertyValues = Record<'title' | 'date' | 'updated', string> & { tags: string[]; categories: string[]; published?: boolean }
type PropertyState = {
  markdown: string
  values: PropertyValues
  baseline: PropertyValues
  dirty: Set<PropertyKey>
  relativeId: string
  relativeIdBaseline: string
  pendingApply?: { requestId: string; keys: Set<PropertyKey>; values: PropertyValues; relativeId: string }
}

const propertyKeys: PropertyKey[] = ['title', 'date', 'updated', 'tags', 'categories', 'published']

const useStyles = makeStyles({
  root: {
    display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: tokens.spacingVerticalM, minWidth: 0, width: '100%', maxWidth: '100%',
    '@supports (-webkit-touch-callout: none)': {
      // Keep the native editing surface above the Fluent wrapper's opaque background.
      // This is local to the form; do not raise it above the drawer or its menus.
      '& input:not([type="checkbox"]):not([type="radio"]), & textarea': { position: 'relative', zIndex: 0 },
    },
  },
  heading: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: tokens.spacingVerticalXXS, minWidth: 0 },
  fields: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: tokens.spacingVerticalM, minWidth: 0, width: '100%', maxWidth: '100%' },
  field: { minWidth: 0, width: '100%', maxWidth: '100%' },
  tagSection: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: tokens.spacingVerticalXS, minWidth: 0, width: '100%', maxWidth: '100%' },
  tagRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: tokens.spacingHorizontalS, alignItems: 'center', minWidth: 0, width: '100%', maxWidth: '100%' },
  tagInput: { minWidth: 0, width: '100%', maxWidth: '100%' },
  tagPicker: { minWidth: 0, width: '100%', maxWidth: '100%', '& input': { minWidth: 0, width: '100%', maxWidth: '100%' } },
  tagGroup: { display: 'flex', flexWrap: 'wrap', gap: tokens.spacingHorizontalXS, minWidth: 0, maxWidth: '100%', width: '100%', '& > *': { minWidth: 0, maxWidth: '100%' } },
  tag: { minWidth: 0, maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' },
  controlButton: { flexShrink: 0, whiteSpace: 'nowrap' },
  titleInput: { minWidth: 0, width: '100%', maxWidth: '100%', boxSizing: 'border-box', resize: 'vertical' },
  actionRow: { position: 'sticky', top: 0, zIndex: 1, paddingBlock: tokens.spacingVerticalS, backgroundColor: tokens.colorNeutralBackground1, display: 'flex', flexWrap: 'wrap', gap: tokens.spacingHorizontalS, justifyContent: 'flex-end' },
  note: { color: tokens.colorNeutralForeground3 },
})

function valuesFrom(markdown: string): PropertyValues {
  const properties = readFrontMatterProperties(markdown)
  return {
    title: properties.title ?? '',
    date: properties.date ?? '',
    updated: properties.updated ?? '',
    tags: properties.tags ?? [],
    categories: properties.categories ?? [],
    published: properties.published,
  }
}

function equalValue(key: PropertyKey, left: PropertyValues[PropertyKey], right: PropertyValues[PropertyKey]) {
  if (key === 'tags' || key === 'categories') return JSON.stringify(left) === JSON.stringify(right)
  if (key === 'published') return (left ?? true) === (right ?? true)
  return left === right
}

function currentHexoDate(timeZone?: string) {
  const now = new Date()
  let zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  let parts: Intl.DateTimeFormatPart[]
  let offsetParts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now)
    offsetParts = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(now)
  } catch {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now)
    offsetParts = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(now)
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '00'
  const offsetLabel = offsetParts.find((item) => item.type === 'timeZoneName')?.value ?? 'GMT'
  const offsetMatch = offsetLabel.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/)
  const offset = offsetMatch ? `${offsetMatch[1]}${offsetMatch[2].padStart(2, '0')}:${offsetMatch[3] ?? '00'}` : '+00:00'
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')} ${offset}`
}

function synchronizePropertyState(current: PropertyState, markdown: string, relativeId: string, settledRequestId?: string): PropertyState {
  const nextValues = valuesFrom(markdown)
  const pendingApply = current.pendingApply
  if (pendingApply && [...pendingApply.keys].every((key) => equalValue(key, nextValues[key], pendingApply.values[key]))) {
    const values = { ...current.values }
    const baseline = { ...current.baseline }
    const dirty = new Set(current.dirty)
    for (const key of propertyKeys) {
      if (pendingApply.keys.has(key)) {
        baseline[key] = nextValues[key] as never
        // A user may have continued editing the form while the transaction settled.
        if (equalValue(key, current.values[key], nextValues[key])) dirty.delete(key)
        else dirty.add(key)
      } else if (!dirty.has(key)) {
        values[key] = nextValues[key] as never
        baseline[key] = nextValues[key] as never
      }
    }
    return {
      markdown,
      values,
      baseline,
      dirty,
      relativeId: current.relativeId,
      relativeIdBaseline: relativeId,
    }
  }
  if (pendingApply && pendingApply.requestId === settledRequestId) {
    current = { ...current, pendingApply: undefined }
  }
  // Keep an unapplied local ID edit, but treat the latest ID from the parent as
  // the acknowledged baseline. Without this, an Apply that changes both the ID
  // and a front matter field would keep comparing a stale baseline against the
  // freshly updated prop and re-render forever (React error #301).
  const keepLocalRelativeId = current.relativeId !== current.relativeIdBaseline
    && current.relativeId !== relativeId
  const nextRelativeId = keepLocalRelativeId ? current.relativeId : relativeId
  if (current.markdown === markdown && current.relativeId === nextRelativeId && current.relativeIdBaseline === relativeId) return current
  const values = { ...current.values }
  const baseline = { ...current.baseline }
  for (const key of propertyKeys) {
    if (!current.dirty.has(key)) {
      values[key] = nextValues[key] as never
      baseline[key] = nextValues[key] as never
    }
  }
  return {
    ...current,
    markdown,
    values,
    baseline,
    relativeId: nextRelativeId,
    relativeIdBaseline: relativeId,
  }
}

export function ArticlePropertiesPanel({
  markdown,
  relativeId,
  relativeIdEditable = true,
  disabled = false,
  onOpenChangeId,
  onOpenYamlSource,
  onApply,
  settledRequestId,
  tagOptions = [],
  categoryOptions = [],
  timeZone,
}: {
  markdown: string
  relativeId: string
  relativeIdEditable?: boolean
  disabled?: boolean
  onOpenChangeId?: () => void
  onOpenYamlSource: () => void
  onApply: (edits: FrontMatterPropertyEdit[], values: PropertyValues, changedKeys: Set<PropertyKey>, relativeId: string) => string | undefined
  settledRequestId?: string
  tagOptions?: string[]
  categoryOptions?: string[]
  timeZone?: string
}) {
  const styles = useStyles()
  const { t } = useTranslation()
  const parsed = useMemo(() => readFrontMatterProperties(markdown), [markdown])
  const markdownValues = useMemo(() => valuesFrom(markdown), [markdown])
  const [storedForm, setStoredForm] = useState<PropertyState>(() => ({
    markdown,
    values: valuesFrom(markdown), baseline: valuesFrom(markdown), dirty: new Set(), relativeId, relativeIdBaseline: relativeId,
  }))
  const form = useMemo(() => synchronizePropertyState(storedForm, markdown, relativeId, settledRequestId), [markdown, relativeId, settledRequestId, storedForm])
  const setForm = (update: (current: PropertyState) => PropertyState) => {
    setStoredForm((current) => update(synchronizePropertyState(current, markdown, relativeId, settledRequestId)))
  }
  const [tagEntry, setTagEntry] = useState('')
  const [categoryEntry, setCategoryEntry] = useState('')
  const [message, setMessage] = useState('')
  const pickerScrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const titleInputRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => () => clearTimeout(pickerScrollTimer.current), [])

  const keepPickerVisible = (open: boolean) => {
    clearTimeout(pickerScrollTimer.current)
    if (!open) return
    const input = document.activeElement
    if (!(input instanceof HTMLInputElement)) return
    pickerScrollTimer.current = setTimeout(() => {
      if (document.activeElement !== input || !input.isConnected) return
      const scroller = input.closest<HTMLElement>('.fui-DrawerBody')
      if (!scroller) return
      const rect = input.getBoundingClientRect()
      const bounds = scroller.getBoundingClientRect()
      const viewport = window.visualViewport
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0) + 12
      const bottom = Math.min(bounds.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 12
      if (rect.bottom > bottom) scroller.scrollTop += rect.bottom - bottom
      else if (rect.top < top) scroller.scrollTop -= top - rect.top
    }, 300)
  }
  // Retain the acknowledged baseline so a later Undo is a new document change,
  // rather than being compared against the already completed Apply request.
  if (form !== storedForm) setStoredForm(form)

  const resizeTitleInput = useCallback(() => {
    const textarea = titleInputRef.current
    if (!textarea || textarea.clientWidth <= 0) return
    const previousHeight = textarea.style.height
    textarea.style.height = 'auto'
    const nextHeight = textarea.scrollHeight
    if (previousHeight && Math.abs(Number.parseFloat(previousHeight) - nextHeight) <= 1) textarea.style.height = previousHeight
    else textarea.style.height = `${nextHeight}px`
  }, [])

  useLayoutEffect(() => {
    resizeTitleInput()
  }, [form.values.title, resizeTitleInput])

  useEffect(() => {
    const textarea = titleInputRef.current
    if (!textarea || typeof ResizeObserver === 'undefined') return undefined
    let observedWidth = 0
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0
      if (width <= 0 || Math.abs(width - observedWidth) < 0.5) return
      observedWidth = width
      resizeTitleInput()
    })
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [resizeTitleInput])

  const hasChanges = form.dirty.size > 0 || form.relativeId !== form.relativeIdBaseline
  const conflictingKeys = propertyKeys.filter((key) => form.dirty.has(key)
    && !equalValue(key, markdownValues[key], form.baseline[key]))

  const updateProperty = <K extends PropertyKey>(key: K, value: PropertyValues[K]) => {
    setMessage('')
    setForm((current) => {
      const dirty = new Set(current.dirty)
      if (equalValue(key, value, current.baseline[key])) dirty.delete(key)
      else dirty.add(key)
      return { ...current, values: { ...current.values, [key]: value }, dirty }
    })
  }

  const removeListItem = (key: 'tags' | 'categories', index: number) => {
    updateProperty(key, form.values[key].filter((_, itemIndex) => itemIndex !== index))
  }

  const apply = () => {
    if (!hasChanges || disabled || form.pendingApply) return
    if (conflictingKeys.length) {
      setMessage(t('editor.articleProperties.conflict'))
      return
    }
    let nextMarkdown = markdown
    const edits: FrontMatterPropertyEdit[] = []
    for (const key of propertyKeys) {
      if (!form.dirty.has(key)) continue
      const fieldValue = form.values[key]
      const value = (key === 'title' || key === 'date' || key === 'updated') && fieldValue === '' ? undefined : fieldValue
      const updated = setFrontMatterProperty(nextMarkdown, key, value)
      if (updated === undefined) {
        setMessage(t('editor.articleProperties.losslessEditUnavailable'))
        return
      }
      nextMarkdown = updated
      edits.push({
        key,
        value,
        expectedValue: form.baseline[key],
        ...(key === 'published' ? { expectedPublishedInvalid: parsed.publishedInvalid } : {}),
      })
    }
    const requestId = onApply(edits, form.values, new Set(form.dirty), form.relativeId)
    if (requestId) {
      setForm((current) => ({ ...current, pendingApply: { requestId, keys: new Set(current.dirty), values: { ...current.values }, relativeId: current.relativeId } }))
    } else {
      setForm(() => ({ ...form, markdown, values: { ...form.values }, baseline: { ...form.values }, dirty: new Set(), relativeId: form.relativeId, relativeIdBaseline: form.relativeId }))
    }
    setMessage('')
  }

  const listField = (key: 'tags' | 'categories', values: string[], label: string, inputValue: string, setInputValue: (value: string) => void, editable: boolean, suggestions: string[]) => (
    <div className={styles.tagSection}>
      <Field className={styles.field} label={label}>
        <TagPicker
          selectedOptions={values}
          disabled={disabled || parsed.status === 'invalid' || !editable}
          onOpenChange={(_, data) => keepPickerVisible(data.open)}
          onOptionSelect={(_, data) => { updateProperty(key, data.selectedOptions); setInputValue('') }}
        >
          <TagPickerControl className={styles.tagPicker}>
            <TagPickerGroup>
              <TagGroup className={styles.tagGroup} dismissible onDismiss={(_, data) => removeListItem(key, values.indexOf(String(data.value)))}>
                {values.map((value, index) => <Tag className={styles.tag} key={`${value}-${index}`} value={value} shape="rounded">{value}</Tag>)}
              </TagGroup>
            </TagPickerGroup>
            <TagPickerInput
              aria-label={label}
              value={inputValue}
              placeholder={t('editor.articleProperties.addValue')}
              onChange={(event) => setInputValue(event.currentTarget.value)}
            />
          </TagPickerControl>
          <TagPickerList>
            {suggestions
              .filter((value) => value.toLocaleLowerCase().includes(inputValue.trim().toLocaleLowerCase()) && !values.includes(value))
              .map((value) => <TagPickerOption key={value} value={value}>{value}</TagPickerOption>)}
            {inputValue.trim() && !values.some((value) => value.toLocaleLowerCase() === inputValue.trim().toLocaleLowerCase())
              && !suggestions.some((value) => value.toLocaleLowerCase() === inputValue.trim().toLocaleLowerCase())
              ? <TagPickerOption value={inputValue.trim()}>{t('editor.articleProperties.addSuggestion', { value: inputValue.trim() })}</TagPickerOption>
              : null}
          </TagPickerList>
        </TagPicker>
      </Field>
      {!editable ? <Text className={styles.note} size={200}>{t(key === 'tags' ? 'editor.articleProperties.complexTags' : 'editor.articleProperties.complexCategories')}</Text> : null}
    </div>
  )

  return (
    <section className={styles.root} aria-labelledby="article-properties-heading">
      <div className={styles.heading}>
        <Text id="article-properties-heading" size={200} className={styles.note}>{t('editor.articleProperties.description')}</Text>
      </div>
      <div className={styles.actionRow}>
        <Button appearance="subtle" onClick={onOpenYamlSource}>{t('editor.articleProperties.editYaml')}</Button>
        <Button appearance="primary" onClick={apply} disabled={!hasChanges || disabled || form.pendingApply !== undefined || conflictingKeys.length > 0}>{t('editor.articleProperties.apply')}</Button>
      </div>
      {hasChanges ? <Text role="status" size={200}>{t('editor.articleProperties.pending')}</Text> : null}
      {parsed.status === 'invalid' ? <Text role="alert">{t('editor.articleProperties.invalidFrontMatter')}</Text> : null}
      <div className={styles.fields}>
        {relativeIdEditable ? (
        <Field className={styles.field} label={t('drafts.relativeIdLabel')}>
            <Input className={styles.tagInput} value={form.relativeId} disabled={disabled} onChange={(_, data) => setForm((current) => ({ ...current, relativeId: data.value }))} />
          </Field>
        ) : (
          <Field className={styles.field} label={t('drafts.relativeIdLabel')}>
            <div className={styles.tagRow}><Input className={styles.tagInput} value={relativeId} readOnly /><Button className={styles.controlButton} disabled={disabled} onClick={onOpenChangeId}>{t('editor.articleProperties.changeIdAction')}</Button></div>
          </Field>
        )}
        <Field className={styles.field} label={t('editor.articleProperties.titleField')}>
          <Textarea ref={titleInputRef} className={styles.titleInput} rows={1} value={form.values.title} disabled={disabled || parsed.status === 'invalid'} onChange={(_, data) => updateProperty('title', data.value)} />
        </Field>
        <Field className={styles.field} label={t('editor.articleProperties.date')}>
          <div className={styles.tagRow}><Input className={styles.tagInput} value={form.values.date} disabled={disabled || parsed.status === 'invalid'} onChange={(_, data) => updateProperty('date', data.value)} placeholder="2026-12-06 12:30:00 +08:00" /><Button className={styles.controlButton} icon={<ClockRegular />} disabled={disabled || parsed.status === 'invalid'} onClick={() => updateProperty('date', currentHexoDate(timeZone))}>{t('editor.articleProperties.now')}</Button></div>
        </Field>
        <Field className={styles.field} label={t('editor.articleProperties.updated')}>
          <div className={styles.tagRow}><Input className={styles.tagInput} value={form.values.updated} disabled={disabled || parsed.status === 'invalid'} onChange={(_, data) => updateProperty('updated', data.value)} /><Button className={styles.controlButton} icon={<ClockRegular />} disabled={disabled || parsed.status === 'invalid'} onClick={() => updateProperty('updated', currentHexoDate(timeZone))}>{t('editor.articleProperties.now')}</Button></div>
        </Field>
        {listField('tags', form.values.tags, t('editor.articleProperties.tags'), tagEntry, setTagEntry, parsed.tagsEditable, tagOptions)}
        {listField('categories', form.values.categories, t('editor.articleProperties.categories'), categoryEntry, setCategoryEntry, parsed.categoriesEditable, categoryOptions)}
        <Field>
          <Checkbox checked={form.values.published ?? true} disabled={disabled || parsed.status === 'invalid'} onChange={(_, data) => updateProperty('published', Boolean(data.checked))} label={t('editor.articleProperties.published')} />
          {parsed.publishedInvalid ? <Text role="alert" size={200}>{t('editor.articleProperties.invalidPublished')}</Text> : null}
        </Field>
      </div>
      {message ? <Text role="alert">{message}</Text> : null}
      {conflictingKeys.length ? (
        <div>
          <Text role="alert">{t('editor.articleProperties.conflict')}</Text>
          <Button appearance="subtle" size="small" onClick={() => {
            const values = valuesFrom(markdown)
            setForm(() => ({ markdown, values, baseline: values, dirty: new Set(), relativeId, relativeIdBaseline: relativeId }))
            setMessage('')
          }}>{t('editor.articleProperties.reload')}</Button>
        </div>
      ) : null}
    </section>
  )
}
