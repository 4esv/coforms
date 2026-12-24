// ADR 0025: the start of the interface. The session comes first, then the shell,
// then the screen that the address names.

import { LayerProvider } from '@astryxdesign/core/Layer'
import { LinkProvider } from '@astryxdesign/core/Link'
import { Theme } from '@astryxdesign/core/theme'
import {
  Component,
  type ComponentType,
  lazy,
  type ReactNode,
  StrictMode,
  Suspense,
  useEffect,
} from 'react'
import { createRoot } from 'react-dom/client'
import { movedTo } from './lib/addresses.js'
import { useDateChoice } from './lib/dates.js'
import { problemOf } from './lib/errors.js'
import { usePref } from './lib/prefs.js'
import { match, navigate, RouterLink, type ScreenProps, usePath } from './lib/router.js'
import { SessionProvider } from './lib/session.js'
import { ROUTES } from './routes.js'
import { useThemeChoice } from './shell/AccountMenu.js'
import { Shell } from './shell/Shell.js'
import { coformsTheme } from './theme/built/coforms.js'
import { EmptyState, ErrorState } from './ui/page.js'
import './styles.css'

const screens = new Map<string, ComponentType<ScreenProps>>()

/** The screen of the address, and the parameters that the address gives it. */
function Screen(): ReactNode {
  const path = usePath()
  for (const route of ROUTES) {
    const params = match(route.path, path)
    if (params === undefined) continue
    let Found = screens.get(route.path)
    if (Found === undefined) {
      Found = lazy(route.load)
      screens.set(route.path, Found)
    }
    return (
      <Fence key={`${route.path} ${Object.values(params).join(' ')}`}>
        <Suspense fallback={null}>
          <Found params={params} />
        </Suspense>
      </Fence>
    )
  }
  return (
    <EmptyState
      title="This page does not exist"
      description="Check the address, or go on from the navigation."
    />
  )
}

/** A mistake in one screen leaves the shell and the other screens alone. */
class Fence extends Component<{ readonly children: ReactNode }, { readonly error?: unknown }> {
  override state: { readonly error?: unknown } = {}
  static getDerivedStateFromError(error: unknown): { readonly error: unknown } {
    return { error }
  }
  override render(): ReactNode {
    if (this.state.error === undefined) return this.props.children
    return (
      <ErrorState problem={problemOf(this.state.error)} onRetry={() => window.location.reload()} />
    )
  }
}

function App(): ReactNode {
  const [theme] = useThemeChoice()
  const path = usePath()
  // The start page is a choice of the person (Preferences); a change of the dates draws all again.
  const [start] = usePref('start', '/inbox')
  useDateChoice()
  const moved =
    path === '/' && window.location.search === ''
      ? start
      : movedTo(new URL(path + window.location.search, window.location.origin))
  useEffect(() => {
    if (moved !== undefined) navigate(moved, { replace: true })
  }, [moved])
  return (
    <Theme theme={coformsTheme} mode={theme}>
      <LinkProvider component={RouterLink}>
        <LayerProvider>
          <SessionProvider
            waiting={null}
            failed={(problem, again) => (
              <ErrorState problem={problem} what="CoForms" onRetry={again} />
            )}
          >
            {moved === undefined ? (
              <Shell>
                <Screen />
              </Shell>
            ) : null}
          </SessionProvider>
        </LayerProvider>
      </LinkProvider>
    </Theme>
  )
}

const root = document.getElementById('root')
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}
