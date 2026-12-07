import { Skeleton, SkeletonItem, makeStyles, tokens } from '@fluentui/react-components'
import { useTranslation } from 'react-i18next'

const useStyles = makeStyles({
  root: {
    display: 'grid',
    gap: tokens.spacingVerticalL,
    paddingBlock: tokens.spacingVerticalL,
    minWidth: 0,
  },
})

export function LoadingState() {
  const styles = useStyles()
  const { t } = useTranslation()

  return (
    <Skeleton className={styles.root} aria-label={t('states.loading')} aria-busy="true" animation="wave">
      <SkeletonItem style={{ width: '35%', height: '28px' }} />
      <SkeletonItem style={{ height: '32px' }} />
      <SkeletonItem style={{ height: '80px' }} />
      <SkeletonItem style={{ height: '80px' }} />
    </Skeleton>
  )
}
