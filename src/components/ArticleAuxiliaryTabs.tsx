import { createMotionComponent, motionTokens, Tab, TabList, makeStyles, tokens } from '@fluentui/react-components'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export type ArticleAuxiliaryTab = 'assets' | 'properties'

const useStyles = makeStyles({
  root: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: tokens.spacingVerticalM, minWidth: 0, width: '100%', maxWidth: '100%' },
  tabs: { minWidth: 0, maxWidth: '100%' },
  panel: { minWidth: 0, width: '100%', maxWidth: '100%' },
  panelContent: { minWidth: 0, width: '100%', maxWidth: '100%' },
})

const PanelEntrance = createMotionComponent({
  keyframes: [
    { opacity: 0, transform: 'translateY(4px)' },
    { opacity: 1, transform: 'translateY(0)' },
  ],
  duration: motionTokens.durationNormal,
  easing: motionTokens.curveDecelerateMid,
  fill: 'none',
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
      <div className={styles.panel} role="tabpanel" id="article-assets-panel" aria-labelledby="article-assets-tab" aria-hidden={selected !== 'assets' || undefined} inert={selected !== 'assets' || undefined} hidden={selected !== 'assets'}>
        <PanelEntrance replayKey={selected === 'assets' ? 'assets' : 'inactive'}><div className={styles.panelContent}>{assets}</div></PanelEntrance>
      </div>
      <div className={styles.panel} role="tabpanel" id="article-properties-panel" aria-labelledby="article-properties-tab" aria-hidden={selected !== 'properties' || undefined} inert={selected !== 'properties' || undefined} hidden={selected !== 'properties'}>
        <PanelEntrance replayKey={selected === 'properties' ? 'properties' : 'inactive'}><div className={styles.panelContent}>{properties}</div></PanelEntrance>
      </div>
    </div>
  )
}
