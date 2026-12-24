// The tabs of the builder. Each is a file of its own that loads when it opens;
// one that is not built is not shown.

import { type ComponentType, type LazyExoticComponent, lazy } from 'react'

type Loaded = { readonly default: ComponentType }

const files = import.meta.glob<Loaded>([
  '../fields/FieldsTab.tsx',
  '../workflow/WorkflowTab.tsx',
  '../permissions/PermissionsTab.tsx',
  '../settings/SettingsTab.tsx',
  '../versions/VersionsTab.tsx',
  '../test/TestTab.tsx',
])
const dialogs = import.meta.glob<{
  readonly default: ComponentType<{ readonly onClose: () => void }>
}>('../publish/PublishDialog.tsx')

export interface BuilderTab {
  readonly key: string
  readonly label: string
  readonly Body: LazyExoticComponent<ComponentType>
}

const tab = (key: string, label: string, file: string): readonly BuilderTab[] => {
  const load = files[file]
  return load === undefined ? [] : [{ key, label, Body: lazy(load) }]
}

/** The tabs of the strip, in order. */
export const TABS: readonly BuilderTab[] = [
  ...tab('fields', 'Fields', '../fields/FieldsTab.tsx'),
  ...tab('workflow', 'Workflow', '../workflow/WorkflowTab.tsx'),
  ...tab('permissions', 'Permissions', '../permissions/PermissionsTab.tsx'),
  ...tab('settings', 'Settings', '../settings/SettingsTab.tsx'),
  ...tab('versions', 'Versions', '../versions/VersionsTab.tsx'),
]

/** Preview and test: a button of the header opens it. */
export const TEST: BuilderTab | undefined = tab(
  'test',
  'Preview and test',
  '../test/TestTab.tsx'
)[0]

const publish = dialogs['../publish/PublishDialog.tsx']
export const PublishDialog = publish === undefined ? undefined : lazy(publish)
