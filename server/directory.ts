// Issue #291, ID-6, ID-7, ADR 0012, ADR 0016: the one directory interface that
// the server uses. `identity.provider` names who answers: Keycloak
// (server/keycloak.ts) or the demo directory in PostgreSQL
// (server/demoDirectory.ts). Every other module reads people and groups here.
// The OpenID Connect sign-in stays in server/keycloak.ts, because the demo
// directory has none.

import { type Config, issuerUrl } from './config.js'
import * as demo from './demoDirectory.js'
import * as keycloak from './keycloak.js'

export { releaseDirectoryPool, useDirectoryPool } from './demoDirectory.js'
export {
  type AdministratorInput,
  type CreateDirectoryUserInput,
  type CreatedDirectoryUser,
  type DirectoryGroup,
  type DirectoryGroupMember,
  type DirectoryUser,
  DirectoryUserExistsError,
} from './keycloak.js'

/** Whether people and groups come from the demo directory (ID-7). */
export function isDemo(config: Config): boolean {
  return config.identity.provider === 'demo'
}

/** What each provider answers, with the signatures of the Keycloak client. */
type Provider = Pick<
  typeof keycloak,
  | 'ensureAdministrator'
  | 'createDirectoryUser'
  | 'deleteDirectoryUser'
  | 'listDirectoryUsers'
  | 'directoryUser'
  | 'disableDirectoryUser'
  | 'listDirectoryGroups'
  | 'directoryGroupMembers'
  | 'directoryGroupsOfUser'
  | 'createDirectoryGroup'
  | 'addGroupMember'
  | 'deleteDirectoryGroup'
>

/** The provider that a configuration names. */
function providerOf(config: Config): Provider {
  return isDemo(config) ? demo : keycloak
}

/** Create or update the first administrator and return the immutable id (DE-1, ID-6). */
export const ensureAdministrator: Provider['ensureAdministrator'] = (config, input) =>
  providerOf(config).ensureAdministrator(config, input)

/** Create one user (ID-6). The demo directory answers an empty password, because it has none. */
export const createDirectoryUser: Provider['createDirectoryUser'] = (config, input) =>
  providerOf(config).createDirectoryUser(config, input)

/** Delete one user. A user that is already gone is success (DE-4). */
export const deleteDirectoryUser: Provider['deleteDirectoryUser'] = (config, id) =>
  providerOf(config).deleteDirectoryUser(config, id)

/** Every user of the directory (ID-6). */
export const listDirectoryUsers: Provider['listDirectoryUsers'] = (config) =>
  providerOf(config).listDirectoryUsers(config)

/** One user by its immutable id, or undefined when the directory does not hold it (ID-5). */
export const directoryUser: Provider['directoryUser'] = (config, id) =>
  providerOf(config).directoryUser(config, id)

/** Disable one user, so the account signs in no more (ID-5). */
export const disableDirectoryUser: Provider['disableDirectoryUser'] = (config, id) =>
  providerOf(config).disableDirectoryUser(config, id)

/** Every group and the members it holds (ID-6, AS-1). */
export const listDirectoryGroups: Provider['listDirectoryGroups'] = (config) =>
  providerOf(config).listDirectoryGroups(config)

/** The members of the named groups, keyed by group id (AS-4). */
export const directoryGroupMembers: Provider['directoryGroupMembers'] = (config, groupIds) =>
  providerOf(config).directoryGroupMembers(config, groupIds)

/** The ids of the groups that one user holds (AS-1). */
export const directoryGroupsOfUser: Provider['directoryGroupsOfUser'] = (config, userId) =>
  providerOf(config).directoryGroupsOfUser(config, userId)

/** The groups that a sign-in records. A directory that does not answer contributes none (ID-4). */
export function signInGroups(config: Config, userId: string): Promise<readonly string[]> {
  return directoryGroupsOfUser(config, userId).catch(() => [])
}

/** Create one group and return its immutable id (ID-6). */
export const createDirectoryGroup: Provider['createDirectoryGroup'] = (config, name) =>
  providerOf(config).createDirectoryGroup(config, name)

/** Add one user to one group. A second add is a no-op (ID-6). */
export const addGroupMember: Provider['addGroupMember'] = (config, groupId, userId) =>
  providerOf(config).addGroupMember(config, groupId, userId)

/** Delete one group. A group that is gone is success (DE-4). */
export const deleteDirectoryGroup: Provider['deleteDirectoryGroup'] = (config, id) =>
  providerOf(config).deleteDirectoryGroup(config, id)

/** Fail when the identity provider does not answer; else say what it is (DE-3, DE-5). */
export async function checkIdentityProvider(config: Config): Promise<string> {
  if (isDemo(config)) {
    await demo.checkDirectory(config)
    return 'the demo directory, for evaluation only'
  }
  await keycloak.oidcConfiguration(config)
  return issuerUrl(config)
}
