import { Button, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowLeftRegular } from '@fluentui/react-icons'
import type { ReactNode } from 'react'

const useStyles = makeStyles({
  root: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalM,
    minWidth: 0,
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  titleBlock: {
    display: 'grid',
    gap: tokens.spacingVerticalXXS,
    flex: 1,
    minWidth: '96px',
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
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    flex: '0 1 auto',
    gap: tokens.spacingHorizontalXS,
    minWidth: 0,
    overflowX: 'auto',
    scrollbarWidth: 'thin',
    whiteSpace: 'nowrap',
  },
})

export function DocumentCommandBar({
  backLabel,
  onBack,
  title,
  status,
  actions,
}: {
  backLabel: string
  onBack: () => void
  title: string
  status?: string
  actions: ReactNode
}) {
  const styles = useStyles()

  return (
    <header className={styles.root}>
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
    </header>
  )
}
