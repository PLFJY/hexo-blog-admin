import { Tab, TabList, makeStyles, tokens } from '@fluentui/react-components'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export type ArticleAuxiliaryTab = 'assets' | 'properties'

const useStyles = makeStyles({
  root: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: tokens.spacingVerticalM, minWidth: 0, width: '100%', maxWidth: '100%' },
  tabs: { minWidth: 0, maxWidth: '100%' },
  panel: { minWidth: 0, width: '100%', maxWidth: '100%' },
})

export function ArticleAuxiliaryTabs({
  selected,
  onSelect,
  assets,
  properties,
}: {
  selected: ArticleAuxiliaryTab
  onSelect: (tab: ArticleAuxiliaryTab) => void
  assets: ReactNode
  properties: ReactNode
}) {
  const styles = useStyles()
  const { t } = useTranslation()
  return (
    <div className={styles.root}>
      <TabList className={styles.tabs} selectedValue={selected} aria-label={t('editor.auxiliaryPanel')} onTabSelect={(_, data) => onSelect(data.value as ArticleAuxiliaryTab)}>
        <Tab id="article-assets-tab" value="assets" aria-controls="article-assets-panel">{t('editor.assetsTab')}</Tab>
        <Tab id="article-properties-tab" value="properties" aria-controls="article-properties-panel">{t('editor.propertiesTab')}</Tab>
      </TabList>
      <div className={styles.panel} role="tabpanel" id="article-assets-panel" aria-labelledby="article-assets-tab" hidden={selected !== 'assets'}>{assets}</div>
      <div className={styles.panel} role="tabpanel" id="article-properties-panel" aria-labelledby="article-properties-tab" hidden={selected !== 'properties'}>{properties}</div>
    </div>
  )
}
