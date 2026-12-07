import { Button, Menu, MenuButton, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, MessageBarActions, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components'
import { ContentPresence } from './ContentPresence'
import { ArrowLeftRegular, DismissRegular, MoreHorizontalRegular } from '@fluentui/react-icons'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const useStyles = makeStyles({
  root: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalM,
    minWidth: 0,
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    '@media (max-width: 900px)': {
      gap: tokens.spacingHorizontalS,
      padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalS}`,
    },
  },
  titleBlock: {
    display: 'grid',
    gap: tokens.spacingVerticalXXS,
    flex: 1,
    minWidth: '96px',
    '@media (max-width: 900px)': { minWidth: 0 },
  },
  title: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  status: {
    color: tokens.colorNeutralForeground3,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    '@media (max-width: 900px)': { maxWidth: '100%' },
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    flex: '0 1 auto',
    gap: tokens.spacingHorizontalXS,
    minWidth: 0,
    overflow: 'visible',
    whiteSpace: 'nowrap',
    '@media (max-width: 900px)': { display: 'none' },
  },
  mobileActions: {
    display: 'none',
    '@media (max-width: 900px)': {
      display: 'flex',
      alignItems: 'center',
      gap: tokens.spacingHorizontalXS,
      minWidth: 0,
    },
  },
  mobilePrimary: {
    flexShrink: 0,
    minHeight: '44px',
    '& button': { minHeight: '44px' },
  },
  moreButton: { minWidth: '44px', minHeight: '44px' },
  notice: {
    minWidth: 0,
    maxWidth: '100%',
    boxSizing: 'border-box',
    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
    gridTemplateAreas: '"icon body actions" "secondaryActions secondaryActions secondaryActions"',
    whiteSpace: 'normal',
  },
  noticeBody: { minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'break-word' },
})

export type MobileDocumentAction = { id: string; label: string; disabled?: boolean; onSelect: () => void }

export function DocumentCommandBar({
  backLabel,
  onBack,
  title,
  status,
  notice,
  onDismissNotice,
  actions,
  mobilePrimaryAction,
  mobileMoreActions = [],
}: {
  backLabel: string
  onBack: () => void
  title: string
  status?: string
  notice?: string
  onDismissNotice?: () => void
  actions: ReactNode
  mobilePrimaryAction?: ReactNode
  mobileMoreActions?: MobileDocumentAction[]
}) {
  const styles = useStyles()
  const { t } = useTranslation()

  return (
    <>
    <header className={styles.root} data-testid="document-command-bar">
      <Tooltip content={backLabel} relationship="label">
        <Button appearance="subtle" size="small" icon={<ArrowLeftRegular />} aria-label={backLabel} onClick={onBack} />
      </Tooltip>
      <div className={styles.titleBlock}>
        <Text className={styles.title} size={300} weight="semibold" title={title}>{title}</Text>
        {status ? <Text className={styles.status} size={200} title={status}>{status}</Text> : null}
      </div>
      <div className={styles.actions} role="group" aria-label={title}>
        {actions}
      </div>
      {mobilePrimaryAction || mobileMoreActions.length > 0 ? (
        <div className={styles.mobileActions}>
          {mobilePrimaryAction ? <div className={styles.mobilePrimary}>{mobilePrimaryAction}</div> : null}
          {mobileMoreActions.length > 0 ? (
            <Menu positioning="below-end">
              <MenuTrigger disableButtonEnhancement>
                <MenuButton className={styles.moreButton} appearance="subtle" icon={<MoreHorizontalRegular />} aria-label={t('actions.more')} />
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {mobileMoreActions.map((action) => (
                    <MenuItem key={action.id} disabled={action.disabled} onClick={action.onSelect}>{action.label}</MenuItem>
                  ))}
                </MenuList>
              </MenuPopover>
            </Menu>
          ) : null}
        </div>
      ) : null}
    </header>
    {notice ? (
      <ContentPresence>
      <MessageBar className={styles.notice} role="status">
        <MessageBarBody className={styles.noticeBody}>{notice}</MessageBarBody>
        {onDismissNotice ? <MessageBarActions containerAction={
          <Tooltip content={t('actions.close')} relationship="label">
            <Button appearance="subtle" icon={<DismissRegular />} aria-label={t('actions.close')} onClick={onDismissNotice} />
          </Tooltip>
        } /> : null}
      </MessageBar>
      </ContentPresence>
    ) : null}
    </>
  )
}
