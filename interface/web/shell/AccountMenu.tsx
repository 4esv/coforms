// Who is signed in, and the choices that are theirs: the theme, the shortcuts,
// the way out. On a demo server "View as" stands apart: it changes who acts.

import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSubMenu,
} from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import type { ReactNode } from 'react'
import { to } from '../lib/addresses.js'
import { useLiveMode, useOnline } from '../lib/live.js'
import { usePref } from '../lib/prefs.js'
import { navigate, usePath } from '../lib/router.js'
import { useSession } from '../lib/session.js'
import { ANYONE } from '../ui/evaluation.js'
import { KeyboardIcon, SettingsIcon, SignOutIcon, SwitchIcon, ThemeIcon } from '../ui/icons.js'
import { Face } from '../ui/status.js'
import css from './shell.module.css'

export type ThemeChoice = 'system' | 'light' | 'dark'
export const useThemeChoice = () => usePref<ThemeChoice>('theme', 'system')

const CONNECTION = {
  none: 'Up to date',
  live: 'Updates at once',
  degraded: 'Updates at once',
  polling: 'Updates every few seconds',
  offline: 'Offline',
} as const

export function AccountMenu(props: {
  readonly collapsed: boolean
  readonly onKeys: () => void
}): ReactNode {
  const session = useSession()
  const { me, demoPeople } = session
  const [theme, setTheme] = useThemeChoice()
  const mode = useLiveMode()
  const online = useOnline()
  const path = usePath()
  // The line has room for one of them; the menu says both.
  const about = session.title ?? session.role
  return (
    <DropdownMenu
      placement="above"
      menuWidth={260}
      renderTrigger={(trigger) => (
        <button
          {...(trigger as object)}
          type="button"
          className={css.account}
          aria-label={`Account: ${me.displayName}`}
          data-account=""
          aria-current={path.startsWith(to.preferences()) ? 'page' : undefined}
        >
          <Face name={me.displayName} size={28} />
          {props.collapsed ? null : (
            <>
              <span className={css.who}>
                <strong className="truncate">{me.displayName}</strong>
                <span className={css.quiet}>{about}</span>
              </span>
              <Icon icon="arrowsUpDown" size="xsm" color="secondary" />
            </>
          )}
        </button>
      )}
    >
      <div className={css.menuWho}>
        <strong>{me.displayName}</strong>
        {session.title === undefined || session.title === session.role ? null : (
          <span className={css.quiet}>{session.title}</span>
        )}
        <span className={css.quiet}>{session.role}</span>
      </div>
      <DropdownMenuDivider />
      {demoPeople === undefined ? null : (
        <>
          <DropdownMenuSubMenu label="View as" icon={SwitchIcon}>
            <DropdownMenuRadioGroup
              label="View as"
              value={me.id}
              onChange={(id) => id !== me.id && void session.viewAs(id)}
            >
              {demoPeople.map((person) => (
                <DropdownMenuRadioItem
                  key={person.id}
                  value={person.id}
                  label={person.displayName}
                  data-demo-person={person.id}
                  {...(person.title === undefined ? {} : { description: person.title })}
                />
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubMenu>
          <div className={`${css.menuNote} ${css.quiet}`} data-evaluation="">
            {ANYONE}
          </div>
          <DropdownMenuDivider />
        </>
      )}
      <DropdownMenuSubMenu label="Theme" icon={ThemeIcon}>
        <DropdownMenuRadioGroup
          label="Theme"
          value={theme}
          onChange={(value) => setTheme(value as ThemeChoice)}
        >
          <DropdownMenuRadioItem value="system" label="Same as the device" />
          <DropdownMenuRadioItem value="light" label="Light" />
          <DropdownMenuRadioItem value="dark" label="Dark" />
        </DropdownMenuRadioGroup>
      </DropdownMenuSubMenu>
      <DropdownMenuItem
        label="Preferences"
        icon={SettingsIcon}
        onClick={() => navigate(to.preferences())}
      />
      <DropdownMenuItem label="Keyboard shortcuts" icon={KeyboardIcon} onClick={props.onKeys} />
      <DropdownMenuDivider />
      <DropdownMenuItem
        label="Sign out"
        icon={SignOutIcon}
        data-logout=""
        onClick={() => void session.signOut()}
      />
      <DropdownMenuDivider />
      <div
        className={`${css.menuNote} ${css.quiet}`}
        data-connection=""
        data-mode={online ? mode : 'offline'}
      >
        {online ? CONNECTION[mode] : CONNECTION.offline}
      </div>
    </DropdownMenu>
  )
}
