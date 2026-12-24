// The icons that Astryx does not name itself. A path on a grid of 20, drawn
// with one stroke; add one here and nowhere else. For a built-in meaning use
// `<Icon icon="search" />` (`npx astryx docs icons`).

import type { ComponentType, SVGProps } from 'react'

const glyph = (path: string, name: string): ComponentType<SVGProps<SVGSVGElement>> => {
  const Glyph = (props: SVGProps<SVGSVGElement>) => (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d={path} />
    </svg>
  )
  Glyph.displayName = name
  return Glyph
}

export const InboxIcon = glyph('M3 11.5 5 4.5h10l2 7v4H3zM3 11.5h4l1 2h4l1-2h4', 'InboxIcon')
export const RequestsIcon = glyph('M3.5 5h13M3.5 10h13M3.5 15h13', 'RequestsIcon')
export const DraftIcon = glyph(
  'M10.5 3H5v14h10v-5.5M9 11.5l.6-2.3 5.7-5.7 1.7 1.7-5.7 5.7z',
  'DraftIcon'
)
export const FormIcon = glyph('M5 2.8h7l3 3v11.4H5zM12 2.8v3h3M7.5 9.3h5M7.5 12.3h5', 'FormIcon')
export const ReportIcon = glyph('M3.5 16.5h13M6 14v-4M10 14V5.5M14 14V8', 'ReportIcon')
export const PeopleIcon = glyph(
  'M7.5 9.5a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6zM2.5 16c0-2.7 2.2-4.2 5-4.2s5 1.5 5 4.2M13 4.2a2.6 2.6 0 0 1 0 5M14.8 12.2c1.7.6 2.7 1.9 2.7 3.8',
  'PeopleIcon'
)
export const PersonIcon = glyph(
  'M10 9.8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 16.5c0-2.7 2.7-4.2 6-4.2s6 1.5 6 4.2',
  'PersonIcon'
)
export const GroupIcon = glyph(
  'M10 7.5v3M5 13.5v-3h10v3M8 3.5h4v4H8zM3 13.5h4v3H3zM13 13.5h4v3h-4z',
  'GroupIcon'
)
export const AccessIcon = glyph(
  'M10 2.8 16 5v4.5c0 3.7-2.4 6.3-6 7.7-3.6-1.4-6-4-6-7.7V5zM7.5 10l1.8 1.8L12.7 8.4',
  'AccessIcon'
)
export const ConnectionIcon = glyph(
  'M8.5 11.5l3-3M7.5 8 5.6 9.9a3 3 0 0 0 4.3 4.3L11.8 12.4M12.5 12l1.9-1.9a3 3 0 0 0-4.3-4.3L8.2 7.6',
  'ConnectionIcon'
)
export const MailIcon = glyph('M3 5h14v10H3zM3 5.8l7 5.2 7-5.2', 'MailIcon')
export const AuditIcon = glyph(
  'M10 17a7 7 0 1 0-6.7-5M3 8.5l.3 3.5 3.4-.6M10 6.3V10l2.6 1.6',
  'AuditIcon'
)
export const BellIcon = glyph(
  'M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.3 1.5H4.2zM8.4 17h3.2',
  'BellIcon'
)
export const PlusIcon = glyph('M10 4.5v11M4.5 10h11', 'PlusIcon')
export const PrintIcon = glyph(
  'M6 7.5V3.3h8v4.2M6 13.5H3.5v-6h13v6H14M6 11.5h8v5.2H6z',
  'PrintIcon'
)
export const LinkIcon = glyph(
  'M8.5 11.5l3-3M7.5 8 5.6 9.9a3 3 0 0 0 4.3 4.3L11.8 12.4M12.5 12l1.9-1.9a3 3 0 0 0-4.3-4.3L8.2 7.6',
  'LinkIcon'
)
export const CommentIcon = glyph('M3.5 4.5h13v9H9.8L6.5 16.5v-3h-3z', 'CommentIcon')
export const FileIcon = glyph('M5.5 2.8h6L15 6.3v10.9H5.5zM11.5 2.8v3.5H15', 'FileIcon')
export const PanelIcon = glyph('M3.5 4h13v12h-13zM12 4v12', 'PanelIcon')
export const BoardIcon = glyph(
  'M3.5 4h3.6v12H3.5zM8.2 4h3.6v8H8.2zM12.9 4h3.6v10h-3.6z',
  'BoardIcon'
)
export const TableIcon = glyph('M3.5 4.5h13v11h-13zM3.5 8h13M8 8v7.5', 'TableIcon')
export const DownloadIcon = glyph('M10 3.5v9M6.5 9.2 10 12.7l3.5-3.5M4 16.2h12', 'DownloadIcon')
export const UndoIcon = glyph('M6.8 4.5 3.5 7.8l3.3 3.3M3.5 7.8h8.7a4 4 0 0 1 0 8H8.5', 'UndoIcon')
export const LockIcon = glyph('M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 6 0V9', 'LockIcon')
export const KeyboardIcon = glyph(
  'M2.8 5.5h14.4v9H2.8zM5.5 8.2h.01M8.5 8.2h.01M11.5 8.2h.01M14.5 8.2h.01M6.5 11.8h7',
  'KeyboardIcon'
)
export const SignOutIcon = glyph(
  'M12 3.8H4.3v12.4H12M8.5 10h8M13.8 7.2 16.6 10l-2.8 2.8',
  'SignOutIcon'
)
export const SwitchIcon = glyph(
  'M4 7h11M12.3 4.3 15 7l-2.7 2.7M16 13H5M7.7 10.3 5 13l2.7 2.7',
  'SwitchIcon'
)
export const ThemeIcon = glyph(
  'M10 3.2a6.8 6.8 0 1 0 0 13.6zM10 3.2a6.8 6.8 0 0 1 0 13.6',
  'ThemeIcon'
)
export const SettingsIcon = glyph(
  'M3.5 6h7M14.5 6h2M12.5 4v4M3.5 14h2M9.5 14h7M7.5 12v4',
  'SettingsIcon'
)
export const FilterIcon = glyph('M3.5 5.5h13M6 10h8M8.5 14.5h3', 'FilterIcon')
export const DensityIcon = glyph('M3.5 4.5h13M3.5 8.2h13M3.5 11.8h13M3.5 15.5h13', 'DensityIcon')
export const EditIcon = glyph('M4 16l.7-3.3 8.4-8.4 2.6 2.6-8.4 8.4z', 'EditIcon')
export const TrashIcon = glyph('M4 5.8h12M8 5.8V3.6h4v2.2M5.6 5.8l.7 10.6h7.4l.7-10.6', 'TrashIcon')
export const CopyIcon = glyph('M7 7h9.3v9.3H7zM13 7V3.7H3.7V13H7', 'CopyIcon')
export const HomeIcon = glyph('M3.5 9.3 10 3.8l6.5 5.5M5.2 8.2v8h9.6v-8', 'HomeIcon')
