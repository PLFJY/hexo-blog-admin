import { Button, makeStyles, tokens } from '@fluentui/react-components'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export type ArticleAuxiliaryTab = 'assets' | 'properties'

const useStyles = makeStyles({
  root: { display: 'grid', gap: tokens.spacingVerticalM, minWidth: 0 },
  tabs: { display: 'flex', gap: tokens.spacingHorizontalXS, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  panel: { minWidth: 0 },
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
      <div className={styles.tabs} role="tablist" aria-label={t('editor.auxiliaryPanel')}>
        <Button role="tab" id="article-assets-tab" aria-controls="article-assets-panel" aria-selected={selected === 'assets'} appearance={selected === 'assets' ? 'primary' : 'subtle'} onClick={() => onSelect('assets')}>{t('editor.assetsTab')}</Button>
        <Button role="tab" id="article-properties-tab" aria-controls="article-properties-panel" aria-selected={selected === 'properties'} appearance={selected === 'properties' ? 'primary' : 'subtle'} onClick={() => onSelect('properties')}>{t('editor.propertiesTab')}</Button>
      </div>
      <div className={styles.panel} role="tabpanel" id="article-assets-panel" aria-labelledby="article-assets-tab" hidden={selected !== 'assets'}>{assets}</div>
      <div className={styles.panel} role="tabpanel" id="article-properties-panel" aria-labelledby="article-properties-tab" hidden={selected !== 'properties'}>{properties}</div>
    </div>
  )
}
