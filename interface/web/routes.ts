// Every address and its screen. A screen is a folder in screens/ with a default
// export; it loads when somebody opens it. The first match wins, so a fixed
// word stands before a parameter.

import type { Route } from './lib/router.js'

const later = (): ReturnType<Route['load']> => import('./screens/later/LaterPage.js')

export const ROUTES: readonly Route[] = [
  { path: '/requests', load: () => import('./screens/requests/RequestsPage.js') },
  { path: '/requests/new', load: () => import('./screens/new-request/ChooseFormPage.js') },
  { path: '/requests/new/:form', load: () => import('./screens/new-request/NewRequestPage.js') },
  { path: '/requests/:id', load: () => import('./screens/request/RequestPage.js') },

  { path: '/inbox', load: () => import('./screens/inbox/InboxPage.js') },

  // Built by the other lanes. Until then the page says where the classic one is.
  { path: '/drafts', load: () => import('./screens/drafts/DraftsPage.js') },
  { path: '/drafts/:id', load: () => import('./screens/new-request/DraftPage.js') },
  { path: '/drafts/:id/review', load: () => import('./screens/new-request/ReviewPage.js') },
  { path: '/forms', load: () => import('./screens/forms/FormsPage.js') },
  { path: '/forms/new', load: () => import('./screens/forms/NewFormPage.js') },
  { path: '/forms/:form', load: later },
  {
    path: '/forms/:form/edit/:tab',
    load: () => import('./screens/builder/frame/BuilderPage.js'),
    stays: ['tab'],
  },
  { path: '/forms/:form/versions', load: () => import('./screens/builder/frame/BuilderPage.js') },
  { path: '/reports', load: () => import('./screens/reports/OverviewPage.js') },
  { path: '/reports/:form', load: () => import('./screens/reports/FormReportPage.js') },
  { path: '/notifications', load: () => import('./screens/notifications/NotificationsPage.js') },
  { path: '/search', load: later },
  { path: '/people', load: () => import('./screens/people/PeoplePage.js') },
  { path: '/people/:id', load: () => import('./screens/people/PersonPage.js') },
  { path: '/groups', load: () => import('./screens/groups/GroupsPage.js') },
  { path: '/groups/:id', load: () => import('./screens/groups/GroupPage.js') },
  { path: '/access', load: () => import('./screens/access/AccessPage.js') },
  { path: '/connections', load: () => import('./screens/connections/ConnectionsPage.js') },
  { path: '/connections/:name', load: () => import('./screens/connections/ConnectionPage.js') },
  { path: '/email', load: () => import('./screens/email/EmailPage.js') },
  { path: '/email/delivery', load: () => import('./screens/email/EmailPage.js') },
  { path: '/audit', load: () => import('./screens/audit/AuditPage.js') },
  { path: '/access/check', load: () => import('./screens/access/AccessPage.js') },
  { path: '/access/roles/:role', load: () => import('./screens/access/RolePage.js') },
  { path: '/preferences', load: () => import('./screens/preferences/PreferencesPage.js') },
  { path: '/preferences/:part', load: () => import('./screens/preferences/PreferencesPage.js') },
  ...(__DEV_PAGES__
    ? [{ path: '/dev/patterns', load: () => import('./dev/PatternsPage.js') }]
    : []),
]
