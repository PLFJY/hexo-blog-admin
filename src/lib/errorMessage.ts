import i18n from '../i18n'

export function getUserFacingErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message !== 'Unknown error') return error.message
  return i18n.t('states.unknownError')
}
