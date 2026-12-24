import { useMediaQuery } from '@astryxdesign/core/hooks'

/** Below this width a page is a phone page: tables are lists and panels are sheets. */
export const usePhone = (): boolean => useMediaQuery('(width < 768px)')
