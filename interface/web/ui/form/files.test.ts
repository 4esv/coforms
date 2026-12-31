// What a file field says before somebody chooses a file (FM-1).

import { expect, test } from 'vitest'
import { FILE_EXTENSIONS, FILE_TYPES } from '../../../../server/files.js'
import { takes } from './files.js'

test('FM-1 a file field says which files it takes and how large', () => {
  const limits = {
    fileBytes: 20 * 1024 * 1024,
    fileTypes: FILE_TYPES,
    fileExtensions: FILE_EXTENSIONS,
  }
  expect(takes(limits)).toBe('PDF, picture, text, Office document or zip, up to 20 MB.')
  expect(takes({ ...limits, fileTypes: ['application/pdf'], fileBytes: 512 * 1024 })).toBe(
    'PDF, up to 0.5 MB.'
  )
})
