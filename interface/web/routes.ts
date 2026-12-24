// Every address and its screen. A screen is a folder in screens/ with a default
// export; it loads when somebody opens it. The first match wins, so a fixed
// word stands before a parameter.

import type { Route } from './lib/router.js'

const later = (): ReturnType<Route['load']> => import('./screens/later/LaterPage.js')

export const ROUTES: readonly Route[] = [
  { path: '/requests', load: () => import('./screens/requests/RequestsPage.js') },
  { path: '/requests/new', load: later },
  { path: '/requests/new/:form', load: later },
  { path: '/requests/:id', load: () => import('./screens/request/RequestPage.js') },

  // Built by the other lanes. Until then the page says where the classic one is.
  { path: '/inbox', load: later },
  { path: '/drafts', load: later },
  { path: '/drafts/:id', load: () => import('./screens/request/RequestPage.js') },
  { path: '/forms', load: () => import('./screens/forms/FormsPage.js') },
  { path: '/forms/new', load: () => import('./screens/forms/NewFormPage.js') },
  { path: '/forms/:form', load: later },
  { path: '/forms/:form/edit/:tab', load: later },
  { path: '/forms/:form/versions', load: later },
  { path: '/reports', load: later },
  { path: '/reports/:form', load: later },
  { path: '/notifications', load: later },
  { path: '/search', load: later },
  { path: '/people', load: later },
  { path: '/people/:id', load: later },
  { path: '/groups', load: later },
  { path: '/groups/:id', load: later },
  { path: '/access', load: later },
  { path: '/connections', load: () => import('./screens/connections/ConnectionsPage.js') },
  { path: '/connections/:name', load: () => import('./screens/connections/ConnectionPage.js') },
  { path: '/email', load: () => import('./screens/email/EmailPage.js') },
  { path: '/email/delivery', load: () => import('./screens/email/EmailPage.js') },
  { path: '/audit', load: () => import('./screens/audit/AuditPage.js') },
  { path: '/preferences', load: later },
  ...(__DEV_PAGES__
    ? [{ path: '/dev/patterns', load: () => import('./dev/PatternsPage.js') }]
    : []),
]
