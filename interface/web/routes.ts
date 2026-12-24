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
  { path: '/forms', load: later },
  { path: '/forms/new', load: later },
  { path: '/forms/:form', load: later },
  {
    path: '/forms/:form/edit/:tab',
    load: () => import('./screens/builder/frame/BuilderPage.js'),
    stays: ['tab'],
  },
  { path: '/forms/:form/versions', load: () => import('./screens/builder/frame/BuilderPage.js') },
  { path: '/reports', load: later },
  { path: '/reports/:form', load: later },
  { path: '/notifications', load: later },
  { path: '/search', load: later },
  { path: '/people', load: () => import('./screens/people/PeoplePage.js') },
  { path: '/people/:id', load: () => import('./screens/people/PersonPage.js') },
  { path: '/groups', load: () => import('./screens/groups/GroupsPage.js') },
  { path: '/groups/:id', load: () => import('./screens/groups/GroupPage.js') },
  { path: '/access', load: () => import('./screens/access/AccessPage.js') },
  { path: '/access/check', load: () => import('./screens/access/AccessPage.js') },
  { path: '/access/roles/:role', load: () => import('./screens/access/RolePage.js') },
  { path: '/connections', load: later },
  { path: '/connections/:name', load: later },
  { path: '/email', load: later },
  { path: '/email/delivery', load: later },
  { path: '/audit', load: later },
  { path: '/preferences', load: later },
  ...(__DEV_PAGES__
    ? [{ path: '/dev/patterns', load: () => import('./dev/PatternsPage.js') }]
    : []),
]
