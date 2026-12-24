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
import {
  BrokenPage,
  NotFoundPage,
  ServerErrorPage,
  SignedOutPage,
  UnreachablePage,
} from './screens/errors/ErrorPages.js'
import { SignInPage } from './screens/sign-in/SignInPage.js'
import { useThemeChoice } from './shell/AccountMenu.js'
import { Shell } from './shell/Shell.js'
import { coformsTheme } from './theme/built/coforms.js'
import { usePhone } from './ui/phone.js'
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
    const own = Object.entries(params).filter(([name]) => route.stays?.includes(name) !== true)
    return (
      <Fence key={`${route.path} ${own.map(([, value]) => value).join(' ')}`}>
        <Suspense fallback={null}>
          <Found params={params} />
        </Suspense>
      </Fence>
    )
  }
  return <NotFoundPage />
}

/** A mistake in one screen leaves the shell and the other screens alone. */
class Fence extends Component<{ readonly children: ReactNode }, { readonly error?: unknown }> {
  override state: { readonly error?: unknown } = {}
  static getDerivedStateFromError(error: unknown): { readonly error: unknown } {
    return { error }
  }
  override render(): ReactNode {
    if (this.state.error === undefined) return this.props.children
    return <BrokenPage problem={problemOf(this.state.error)} />
  }
}

/**
 * Where a line about an act stands: beside the primary button, never over it. On a
 * desktop that button is at the end of the page or at its top, on a phone at the thumb.
 */
const BESIDE = { position: 'bottomStart', maxVisible: 2, inset: { bottom: 72 } } as const
const ABOVE = { position: 'topStart', maxVisible: 1, inset: { top: 56 } } as const

function App(): ReactNode {
  const [theme] = useThemeChoice()
  const path = usePath()
  const phone = usePhone()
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
        <LayerProvider toast={phone ? ABOVE : BESIDE}>
          {path === '/sign-in' ? (
            <SignInPage />
          ) : path === '/signed-out' ? (
            <SignedOutPage />
          ) : (
            <SessionProvider
              waiting={null}
              failed={(problem, again) =>
                problem.kind === 'offline' ? (
                  <UnreachablePage onRetry={again} />
                ) : (
                  <ServerErrorPage problem={problem} onRetry={again} />
                )
              }
            >
              {moved === undefined ? (
                <Shell>
                  <Screen />
                </Shell>
              ) : null}
            </SessionProvider>
          )}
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
