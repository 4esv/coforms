// Issue #216, DE-2, DE-3, ADR 0011: the one configuration surface. Precedence
// is command-line flag, `COFORMS_*` environment, TOML file, default. The file is
// `/etc/coforms/coforms.toml` by default and `coforms init` writes it with mode
// 0600. Secrets live in the file or the environment, never in the repository.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parse, stringify } from 'smol-toml'
import { DEFAULT_ABSENCE_DAYS } from '../engine/absence.js'
import { isTimeZone } from '../engine/wording.js'

/** The identity provider settings of an installation (ADR 0012). */
export type KeycloakConfig = {
  readonly url: string
  /**
   * The base URL a browser opens, when it differs from the one the server
   * calls, as in the Compose stack. An empty value means `url` is both.
   */
  readonly publicUrl: string
  readonly realm: string
  readonly clientId: string
  readonly clientSecret: string
  readonly adminUser: string
  readonly adminPassword: string
}

/** Where people and groups come from (ID-1, ID-7). */
export const IDENTITY_PROVIDERS = ['keycloak', 'demo'] as const

export type IdentityProvider = (typeof IDENTITY_PROVIDERS)[number]

/** One of the known identity providers, or an error that names them (ID-7). */
function providerOf(value: string): IdentityProvider {
  const provider = IDENTITY_PROVIDERS.find((known) => known === value)
  if (provider === undefined) {
    throw new Error(
      `invalid identity.provider: ${value}; it is one of ${IDENTITY_PROVIDERS.join(', ')}`
    )
  }
  return provider
}

/** The choice of identity provider (ID-7, ADR 0016). */
export type IdentityConfig = {
  /** `demo` replaces Keycloak with a directory in PostgreSQL, for evaluation only. */
  readonly provider: IdentityProvider
  /**
   * The key that a first visit to a demo server must carry. An empty value
   * leaves the demo open to everyone who can reach it.
   */
  readonly demoKey: string
}

/** What a demo server does by itself (ID-7). */
export type DemoConfig = {
  /**
   * When the worker starts the demo organization again from nothing, as
   * `daily 04:00 UTC`. An empty value keeps what people do in the demo.
   */
  readonly reset: string
}

/**
 * How many requests one minute may hold (ID-7, ADR 0024). Zero sets no limit,
 * which is the default: an installation whose people sign in needs none.
 */
export type LimitsConfig = {
  /** Requests that change something, from one client address. */
  readonly writes: number
  /** The same, from all addresses together. */
  readonly writesTotal: number
  /** Wrong demo keys from one client address. */
  readonly keyTries: number
  /** The same, from all addresses together. */
  readonly keyTriesTotal: number
  /**
   * The proxies whose `X-Forwarded-For` names the client: addresses, CIDR
   * ranges, or `private` for every private address. From any other address the
   * header is not read.
   */
  readonly trustedProxies: readonly string[]
}

/** The keys of agents (AG-1, ADR 0035). */
export type AgentsConfig = {
  /** Whether people can make keys. When it is false, no key works, also none that exists. */
  readonly enabled: boolean
  /** How long a key lasts at most, in days. */
  readonly maxDays: number
  /** The changes that one key may make in a minute. Zero sets no limit. */
  readonly writes: number
}

/** What the connectors of an installation may reach (ADR 0024). */
export type ConnectorsConfig = {
  /** Hosts, addresses and CIDR ranges in a private network that a connector may call. */
  readonly privateHosts: readonly string[]
}

/** The session settings of an installation (ADR 0012, #218). */
export type SessionConfig = {
  readonly cookieName: string
  readonly idleMinutes: number
  readonly absoluteHours: number
  /**
   * The base64 32-byte key that encrypts the refresh token at rest (ADR 0012,
   * #218). `coforms init` writes one when the configuration has none; an empty
   * value means the installation cannot store a refresh token.
   */
  readonly encryptionKey: string
}

/** The mail settings of an installation (SE-1, SE-2, #240). */
export type MailConfig = {
  /**
   * The SMTP URL that the worker sends through (`smtp://host:port`, with
   * credentials and TLS options in the URL). An empty value disables email:
   * the worker leaves the outbox queued and sends nothing, so a small
   * installation runs without a mail server.
   */
  readonly smtpUrl: string
  /** The envelope sender of every coforms email (`COFORMS_MAIL_FROM`). */
  readonly from: string
}

/** The directory settings of an installation (ID-5, #267). */
export type DirectoryConfig = {
  /**
   * How often the worker synchronizes every known account with the directory,
   * in seconds (ID-5): group membership, a disabled or deleted user
   * deprovisioned, a re-enabled user provisioned again. Zero disables the
   * schedule; sign-in still synchronizes the person who signs in.
   */
  readonly syncSeconds: number
}

/** The absences that people name a stand-in for (AS-8, ADR 0038). */
export type AbsenceConfig = {
  /** The longest period, in days, so that a forgotten end does not leave the work with somebody else. */
  readonly longestDays: number
}

/** The files that people attach (FM-1, ADR 0031). */
export type FilesConfig = {
  /** The largest file, in megabytes. A proxy in front of the server needs the same limit. */
  readonly maxMegabytes: number
  /** The most that one person may upload in a day, in megabytes, so that nobody fills the disk alone. */
  readonly dailyMegabytes: number
}

/**
 * One connector secret (SE-6, SE-7, ADR 0015). A connector on the log names
 * it; the value stays in the configuration. An HTTP secret goes only to
 * `origin`; a SQL secret is the database URL itself.
 */
export type ConnectorSecret =
  | {
      /** The scheme, host and port that may receive it. */
      readonly origin: string
      /** The whole `Authorization` header value, for example `Bearer ...`. */
      readonly authorization?: string
      /** The key that signs each request, so the receiver knows who sent it (ADR 0023). */
      readonly signingKey?: string
      /** The part of the address that is itself a secret, as in a chat webhook. */
      readonly path?: string
    }
  | {
      /** `postgres://` or `sqlserver://` with the user, password and database. */
      readonly url: string
    }

/** The configuration that `serve`, `migrate`, `worker`, `admin` and `doctor` read. */
export type Config = {
  /** The name of the organization, as the interface shows it; empty shows none. */
  readonly organization: string
  readonly publicUrl: string
  readonly httpAddr: string
  readonly databaseUrl: string
  readonly identity: IdentityConfig
  readonly demo: DemoConfig
  readonly keycloak: KeycloakConfig
  readonly session: SessionConfig
  readonly mail: MailConfig
  readonly directory: DirectoryConfig
  readonly limits: LimitsConfig
  readonly agents: AgentsConfig
  readonly connectors: ConnectorsConfig
  readonly files: FilesConfig
  readonly absence: AbsenceConfig
  /** `[connectorSecrets.<name>]`, or `COFORMS_CONNECTOR_SECRETS` as JSON. */
  readonly connectorSecrets: Readonly<Record<string, ConnectorSecret>>
  readonly logLevel: string
  /**
   * The time zone of the organization, by its name in the IANA list. Emails and
   * printed requests show their times in it, because they cannot ask the reader.
   */
  readonly timeZone: string
}

/** The path that `coforms init` writes when no `--config` is given (ADR 0011). */
export const DEFAULT_CONFIG_PATH = '/etc/coforms/coforms.toml'

/** The configuration before any file, environment or flag. */
export const defaultConfig: Config = {
  organization: '',
  publicUrl: 'http://localhost:8080',
  httpAddr: '0.0.0.0:8080',
  databaseUrl: 'postgres://coforms:coforms@localhost:5432/coforms',
  identity: {
    provider: 'keycloak',
    demoKey: '',
  },
  demo: {
    reset: '',
  },
  keycloak: {
    url: 'http://localhost:8081',
    publicUrl: '',
    realm: 'coforms-local',
    clientId: 'coforms',
    clientSecret: 'coforms-dev-secret',
    adminUser: 'admin',
    adminPassword: 'admin',
  },
  session: {
    cookieName: 'coforms_session',
    idleMinutes: 30,
    absoluteHours: 12,
    encryptionKey: '',
  },
  mail: {
    smtpUrl: '',
    from: 'coforms@localhost',
  },
  directory: {
    syncSeconds: 300,
  },
  limits: {
    writes: 0,
    writesTotal: 0,
    keyTries: 0,
    keyTriesTotal: 0,
    trustedProxies: [],
  },
  agents: {
    enabled: true,
    maxDays: 365,
    writes: 60,
  },
  connectors: {
    privateHosts: [],
  },
  files: {
    maxMegabytes: 20,
    dailyMegabytes: 1000,
  },
  absence: {
    longestDays: DEFAULT_ABSENCE_DAYS,
  },
  connectorSecrets: {},
  logLevel: 'info',
  timeZone: 'UTC',
}

/** The flags that name a configuration value, and the key it sets. */
const FLAG_FIELDS: Readonly<Record<string, readonly string[]>> = {
  '--organization': ['organization'],
  '--public-url': ['publicUrl'],
  '--http-addr': ['httpAddr'],
  '--database-url': ['databaseUrl'],
  '--log-level': ['logLevel'],
  '--time-zone': ['timeZone'],
  '--identity-provider': ['identity', 'provider'],
  '--demo-key': ['identity', 'demoKey'],
  '--keycloak-url': ['keycloak', 'url'],
  '--keycloak-public-url': ['keycloak', 'publicUrl'],
  '--keycloak-realm': ['keycloak', 'realm'],
  '--keycloak-client-id': ['keycloak', 'clientId'],
  '--keycloak-client-secret': ['keycloak', 'clientSecret'],
  '--keycloak-admin-user': ['keycloak', 'adminUser'],
  '--keycloak-admin-password': ['keycloak', 'adminPassword'],
  '--session-cookie-name': ['session', 'cookieName'],
  '--session-idle-minutes': ['session', 'idleMinutes'],
  '--session-absolute-hours': ['session', 'absoluteHours'],
  '--session-encryption-key': ['session', 'encryptionKey'],
  '--smtp-url': ['mail', 'smtpUrl'],
  '--mail-from': ['mail', 'from'],
  '--directory-sync-seconds': ['directory', 'syncSeconds'],
  '--files-max-megabytes': ['files', 'maxMegabytes'],
  '--files-daily-megabytes': ['files', 'dailyMegabytes'],
  '--absence-longest-days': ['absence', 'longestDays'],
}

/** The environment variables that name a configuration value, and the key they set. */
const ENV_FIELDS: Readonly<Record<string, readonly string[]>> = {
  COFORMS_ORGANIZATION: ['organization'],
  COFORMS_PUBLIC_URL: ['publicUrl'],
  COFORMS_HTTP_ADDR: ['httpAddr'],
  COFORMS_DATABASE_URL: ['databaseUrl'],
  COFORMS_LOG_LEVEL: ['logLevel'],
  COFORMS_TIME_ZONE: ['timeZone'],
  COFORMS_IDENTITY_PROVIDER: ['identity', 'provider'],
  COFORMS_DEMO_KEY: ['identity', 'demoKey'],
  COFORMS_KEYCLOAK_URL: ['keycloak', 'url'],
  COFORMS_KEYCLOAK_PUBLIC_URL: ['keycloak', 'publicUrl'],
  COFORMS_KEYCLOAK_REALM: ['keycloak', 'realm'],
  COFORMS_KEYCLOAK_CLIENT_ID: ['keycloak', 'clientId'],
  COFORMS_KEYCLOAK_CLIENT_SECRET: ['keycloak', 'clientSecret'],
  COFORMS_KEYCLOAK_ADMIN_USER: ['keycloak', 'adminUser'],
  COFORMS_KEYCLOAK_ADMIN_PASSWORD: ['keycloak', 'adminPassword'],
  COFORMS_SESSION_COOKIE_NAME: ['session', 'cookieName'],
  COFORMS_SESSION_IDLE_MINUTES: ['session', 'idleMinutes'],
  COFORMS_SESSION_ABSOLUTE_HOURS: ['session', 'absoluteHours'],
  COFORMS_SESSION_ENCRYPTION_KEY: ['session', 'encryptionKey'],
  COFORMS_SMTP_URL: ['mail', 'smtpUrl'],
  COFORMS_MAIL_FROM: ['mail', 'from'],
  COFORMS_DIRECTORY_SYNC_SECONDS: ['directory', 'syncSeconds'],
  COFORMS_DEMO_RESET: ['demo', 'reset'],
  COFORMS_LIMIT_WRITES: ['limits', 'writes'],
  COFORMS_LIMIT_WRITES_TOTAL: ['limits', 'writesTotal'],
  COFORMS_LIMIT_KEY_TRIES: ['limits', 'keyTries'],
  COFORMS_LIMIT_KEY_TRIES_TOTAL: ['limits', 'keyTriesTotal'],
  COFORMS_TRUSTED_PROXIES: ['limits', 'trustedProxies'],
  COFORMS_AGENTS: ['agents', 'enabled'],
  COFORMS_AGENTS_MAX_DAYS: ['agents', 'maxDays'],
  COFORMS_AGENTS_WRITES: ['agents', 'writes'],
  COFORMS_CONNECTOR_PRIVATE_HOSTS: ['connectors', 'privateHosts'],
  COFORMS_FILES_MAX_MEGABYTES: ['files', 'maxMegabytes'],
  COFORMS_FILES_DAILY_MEGABYTES: ['files', 'dailyMegabytes'],
  COFORMS_ABSENCE_LONGEST_DAYS: ['absence', 'longestDays'],
}

/** The deprecated OIDC names that an existing Compose file and unit may still carry. */
const OIDC_ENV_FIELDS: Readonly<Record<string, readonly string[]>> = {
  COFORMS_OIDC_ISSUER_URL: ['keycloak', 'issuer'],
  COFORMS_OIDC_CLIENT_ID: ['keycloak', 'clientId'],
  COFORMS_OIDC_CLIENT_SECRET: ['keycloak', 'clientSecret'],
}

/** A mutable copy of the configuration keyed by the flat names above. */
type Draft = {
  organization: string
  publicUrl: string
  httpAddr: string
  databaseUrl: string
  logLevel: string
  timeZone: string
  identity: {
    provider: string
    demoKey: string
  }
  demo: {
    reset: string
  }
  keycloak: {
    url: string
    publicUrl: string
    realm: string
    clientId: string
    clientSecret: string
    adminUser: string
    adminPassword: string
  }
  session: {
    cookieName: string
    idleMinutes: number
    absoluteHours: number
    encryptionKey: string
  }
  mail: {
    smtpUrl: string
    from: string
  }
  directory: {
    syncSeconds: number
  }
  limits: {
    writes: number
    writesTotal: number
    keyTries: number
    keyTriesTotal: number
    trustedProxies: readonly string[]
  }
  agents: {
    enabled: unknown
    maxDays: number
    writes: number
  }
  connectors: {
    privateHosts: readonly string[]
  }
  files: {
    maxMegabytes: number
    dailyMegabytes: number
  }
  absence: {
    longestDays: number
  }
  connectorSecrets: Record<string, unknown>
}

/** Read the configuration: defaults, then file, then environment, then flags. */
export function loadConfig(
  flags: ReadonlyMap<string, readonly string[]>,
  env: NodeJS.ProcessEnv = process.env
): Config {
  const path = configPath(flags, env)
  const draft = draftOf(defaultConfig)
  const fromFile = existsSync(path)
    ? (parse(readFileSync(path, 'utf8')) as Record<string, unknown>)
    : {}
  const fromEnv = envValues(env)
  const fromFlags = flagValues(flags)

  applyValues(draft, fromFile)
  applyValues(draft, fromEnv)
  applyValues(draft, fromFlags)

  // `coforms init` is given the public URL and no listen address, so the
  // server listens where the public URL points. An explicit address wins.
  if (
    !hasNested(fromFile, ['httpAddr']) &&
    !hasNested(fromEnv, ['httpAddr']) &&
    !hasNested(fromFlags, ['httpAddr'])
  ) {
    draft.httpAddr = addressOfUrl(draft.publicUrl)
  }

  return finalize(draft)
}

/** The configuration path: the `--config` flag, `COFORMS_CONFIG`, or the default. */
export function configPath(
  flags: ReadonlyMap<string, readonly string[]>,
  env: NodeJS.ProcessEnv = process.env
): string {
  return flags.get('--config')?.[0] ?? env.COFORMS_CONFIG ?? DEFAULT_CONFIG_PATH
}

/** Write the configuration with mode 0600, creating its directory (ADR 0011). */
export function writeConfig(config: Config, path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${stringify(tomlOf(config))}\n`, { mode: 0o600 })
  // `writeFileSync` does not change the mode of an existing file.
  chmodSync(path, 0o600)
}

/** The realm at the address the server calls (ADR 0012). */
export function issuerUrl(config: Config): string {
  return `${config.keycloak.url.replace(/\/+$/, '')}/realms/${config.keycloak.realm}`
}

/**
 * The realm at the address a browser opens. This is the issuer the identity
 * provider names in its tokens, so the server checks tokens against it.
 */
export function publicIssuerUrl(config: Config): string {
  const base = config.keycloak.publicUrl || config.keycloak.url
  return `${base.replace(/\/+$/, '')}/realms/${config.keycloak.realm}`
}

/** The `host:port` that the HTTP server binds. */
export function listenAddress(config: Config): { hostname: string; port: number } {
  const value = config.httpAddr.trim()
  const separator = value.lastIndexOf(':')
  if (separator === -1) return { hostname: '0.0.0.0', port: Number(value) }
  const hostname = value.slice(0, separator) || '0.0.0.0'
  const port = Number(value.slice(separator + 1))
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`invalid http address: ${config.httpAddr}`)
  }
  return { hostname, port }
}

/** The listen address of a public URL, so `init` serves where it says. */
function addressOfUrl(publicUrl: string): string {
  const url = new URL(publicUrl)
  const port = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port
  return `${url.hostname}:${port}`
}

/** The values that the environment carries, as nested paths. */
function envValues(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const values: Record<string, Record<string, unknown> | unknown> = {}
  for (const [name, path] of Object.entries(ENV_FIELDS)) {
    const value = env[name]
    if (value !== undefined && value !== '') setPath(values, path, value)
  }
  for (const [name, path] of Object.entries(OIDC_ENV_FIELDS)) {
    const value = env[name]
    if (value === undefined || value === '') continue
    if (path[1] === 'issuer') {
      const issuer = splitIssuer(value)
      setPath(values, ['keycloak', 'url'], issuer.url)
      setPath(values, ['keycloak', 'realm'], issuer.realm)
    } else {
      setPath(values, path, value)
    }
  }
  const secrets = env.COFORMS_CONNECTOR_SECRETS
  if (secrets !== undefined && secrets !== '') {
    try {
      values.connectorSecrets = JSON.parse(secrets)
    } catch {
      // The parser's message quotes its input, which holds the secrets.
      throw new Error('invalid COFORMS_CONNECTOR_SECRETS: it is not JSON')
    }
  }
  return values
}

/** The values that the command line carries, as nested paths. */
function flagValues(flags: ReadonlyMap<string, readonly string[]>): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const [name, path] of Object.entries(FLAG_FIELDS)) {
    const found = flags.get(name)?.[0]
    if (found !== undefined) setPath(values, path, found)
  }
  return values
}

/** Split `http://host/realms/<realm>` into the base URL and the realm. */
function splitIssuer(value: string): { url: string; realm: string } {
  const marker = value.indexOf('/realms/')
  if (marker === -1) {
    return { url: value.replace(/\/+$/, ''), realm: defaultConfig.keycloak.realm }
  }
  const realm = value.slice(marker + '/realms/'.length).replace(/\/+$/, '')
  return { url: value.slice(0, marker), realm: realm === '' ? defaultConfig.keycloak.realm : realm }
}

/** Set one nested value. The path names a top-level field or a `[section]` field. */
function setPath(target: Record<string, unknown>, path: readonly string[], value: unknown): void {
  if (path.length === 1) {
    target[path[0]] = value
    return
  }
  const section = sectionOf(target[path[0]])
  if (section === undefined) {
    target[path[0]] = { [path[1]]: value }
    return
  }
  section[path[1]] = value
}

/** Whether a nested path is present. */
function hasNested(values: Record<string, unknown>, path: readonly string[]): boolean {
  if (path.length === 1) return values[path[0]] !== undefined
  const section = sectionOf(values[path[0]])
  return section !== undefined && section[path[1]] !== undefined
}

/** One nested section of a value map, or undefined when the value is not a table. */
function sectionOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  // SAFETY: the check above admits only a non-array object, which is the shape
  // that a TOML table parses to.
  return value as Record<string, unknown>
}

/** Apply a nested value map to a draft. */
function applyValues(draft: Draft, values: Record<string, unknown>): void {
  draft.organization = text(values.organization, draft.organization)
  draft.publicUrl = text(values.publicUrl, draft.publicUrl)
  draft.httpAddr = text(values.httpAddr, draft.httpAddr)
  draft.databaseUrl = text(values.databaseUrl, draft.databaseUrl)
  draft.logLevel = text(values.logLevel, draft.logLevel)
  draft.timeZone = text(values.timeZone, draft.timeZone)

  const identity = section(values.identity)
  if (identity !== undefined) {
    draft.identity.provider = text(identity.provider, draft.identity.provider)
    draft.identity.demoKey = text(identity.demoKey, draft.identity.demoKey)
  }

  const demo = section(values.demo)
  if (demo !== undefined) draft.demo.reset = text(demo.reset, draft.demo.reset)

  const keycloak = section(values.keycloak)
  if (keycloak !== undefined) {
    draft.keycloak.url = text(keycloak.url, draft.keycloak.url)
    draft.keycloak.publicUrl = text(keycloak.publicUrl, draft.keycloak.publicUrl)
    draft.keycloak.realm = text(keycloak.realm, draft.keycloak.realm)
    draft.keycloak.clientId = text(keycloak.clientId, draft.keycloak.clientId)
    draft.keycloak.clientSecret = text(keycloak.clientSecret, draft.keycloak.clientSecret)
    draft.keycloak.adminUser = text(keycloak.adminUser, draft.keycloak.adminUser)
    draft.keycloak.adminPassword = text(keycloak.adminPassword, draft.keycloak.adminPassword)
  }

  const session = section(values.session)
  if (session !== undefined) {
    draft.session.cookieName = text(session.cookieName, draft.session.cookieName)
    draft.session.idleMinutes = numberValue(session.idleMinutes, draft.session.idleMinutes)
    draft.session.absoluteHours = numberValue(session.absoluteHours, draft.session.absoluteHours)
    draft.session.encryptionKey = text(session.encryptionKey, draft.session.encryptionKey)
  }

  const mail = section(values.mail)
  if (mail !== undefined) {
    draft.mail.smtpUrl = text(mail.smtpUrl, draft.mail.smtpUrl)
    draft.mail.from = text(mail.from, draft.mail.from)
  }

  const directory = section(values.directory)
  if (directory !== undefined) {
    draft.directory.syncSeconds = numberValue(directory.syncSeconds, draft.directory.syncSeconds)
  }

  const limits = section(values.limits)
  if (limits !== undefined) {
    draft.limits.writes = numberValue(limits.writes, draft.limits.writes)
    draft.limits.writesTotal = numberValue(limits.writesTotal, draft.limits.writesTotal)
    draft.limits.keyTries = numberValue(limits.keyTries, draft.limits.keyTries)
    draft.limits.keyTriesTotal = numberValue(limits.keyTriesTotal, draft.limits.keyTriesTotal)
    draft.limits.trustedProxies = listValue(limits.trustedProxies, draft.limits.trustedProxies)
  }

  const agents = section(values.agents)
  if (agents !== undefined) {
    draft.agents.enabled = agents.enabled ?? draft.agents.enabled
    draft.agents.maxDays = numberValue(agents.maxDays, draft.agents.maxDays)
    draft.agents.writes = numberValue(agents.writes, draft.agents.writes)
  }

  const connectors = section(values.connectors)
  if (connectors !== undefined) {
    draft.connectors.privateHosts = listValue(
      connectors.privateHosts,
      draft.connectors.privateHosts
    )
  }

  const files = section(values.files)
  if (files !== undefined) {
    draft.files.maxMegabytes = numberValue(files.maxMegabytes, draft.files.maxMegabytes)
    draft.files.dailyMegabytes = numberValue(files.dailyMegabytes, draft.files.dailyMegabytes)
  }

  const absence = section(values.absence)
  if (absence !== undefined) {
    draft.absence.longestDays = numberValue(absence.longestDays, draft.absence.longestDays)
  }

  // A later source replaces a secret of the same name as a whole, so a header
  // never pairs with the origin of another source.
  Object.assign(draft.connectorSecrets, section(values.connectorSecrets))
}

/** A string field, or the value already in the draft. */
function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

/** A number field, or the value already in the draft. */
function numberValue(value: unknown, fallback: number): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return fallback
}

/** A list of texts: a TOML array, or one text with commas from the environment. */
function listValue(value: unknown, fallback: readonly string[]): readonly string[] {
  const entries = typeof value === 'string' ? value.split(',') : value
  if (!Array.isArray(entries)) return fallback
  return entries.map((entry) => String(entry).trim()).filter((entry) => entry !== '')
}

/** One `[section]` of a parsed TOML document. */
function section(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  // SAFETY: the check above admits only a non-array object, which is the shape
  // that a TOML table parses to.
  return value as Record<string, unknown>
}

/** A mutable copy of a configuration. */
function draftOf(config: Config): Draft {
  return {
    organization: config.organization,
    publicUrl: config.publicUrl,
    httpAddr: config.httpAddr,
    databaseUrl: config.databaseUrl,
    logLevel: config.logLevel,
    timeZone: config.timeZone,
    identity: { ...config.identity },
    demo: { ...config.demo },
    keycloak: { ...config.keycloak },
    session: { ...config.session },
    mail: { ...config.mail },
    directory: { ...config.directory },
    limits: { ...config.limits },
    agents: { ...config.agents },
    connectors: { ...config.connectors },
    files: { ...config.files },
    absence: { ...config.absence },
    connectorSecrets: { ...config.connectorSecrets },
  }
}

/** The configuration as a plain object, with the numeric fields coerced. */
function finalize(draft: Draft): Config {
  return {
    organization: String(draft.organization).trim(),
    publicUrl: String(draft.publicUrl).replace(/\/+$/, ''),
    httpAddr: String(draft.httpAddr),
    databaseUrl: String(draft.databaseUrl),
    logLevel: String(draft.logLevel),
    timeZone: zoneOf(String(draft.timeZone)),
    identity: {
      provider: providerOf(draft.identity.provider),
      demoKey: String(draft.identity.demoKey),
    },
    demo: { reset: resetOf(String(draft.demo.reset)) },
    keycloak: {
      url: String(draft.keycloak.url).replace(/\/+$/, ''),
      publicUrl: String(draft.keycloak.publicUrl).replace(/\/+$/, ''),
      realm: String(draft.keycloak.realm),
      clientId: String(draft.keycloak.clientId),
      clientSecret: String(draft.keycloak.clientSecret),
      adminUser: String(draft.keycloak.adminUser),
      adminPassword: String(draft.keycloak.adminPassword),
    },
    session: {
      cookieName: String(draft.session.cookieName),
      idleMinutes: positiveNumber(draft.session.idleMinutes, 'session.idleMinutes'),
      absoluteHours: positiveNumber(draft.session.absoluteHours, 'session.absoluteHours'),
      encryptionKey: String(draft.session.encryptionKey),
    },
    mail: {
      smtpUrl: String(draft.mail.smtpUrl),
      from: String(draft.mail.from),
    },
    directory: {
      syncSeconds: nonNegativeNumber(draft.directory.syncSeconds, 'directory.syncSeconds'),
    },
    limits: {
      writes: nonNegativeNumber(draft.limits.writes, 'limits.writes'),
      writesTotal: nonNegativeNumber(draft.limits.writesTotal, 'limits.writesTotal'),
      keyTries: nonNegativeNumber(draft.limits.keyTries, 'limits.keyTries'),
      keyTriesTotal: nonNegativeNumber(draft.limits.keyTriesTotal, 'limits.keyTriesTotal'),
      trustedProxies: [...draft.limits.trustedProxies],
    },
    agents: {
      enabled: switchOf(draft.agents.enabled, 'agents.enabled'),
      maxDays: positiveNumber(draft.agents.maxDays, 'agents.maxDays'),
      writes: nonNegativeNumber(draft.agents.writes, 'agents.writes'),
    },
    connectors: { privateHosts: [...draft.connectors.privateHosts] },
    files: {
      maxMegabytes: positiveNumber(draft.files.maxMegabytes, 'files.maxMegabytes'),
      dailyMegabytes: positiveNumber(draft.files.dailyMegabytes, 'files.dailyMegabytes'),
    },
    absence: { longestDays: positiveNumber(draft.absence.longestDays, 'absence.longestDays') },
    connectorSecrets: Object.fromEntries(
      Object.entries(draft.connectorSecrets).map(([name, value]) => [name, secretOf(name, value)])
    ),
  }
}

/** One connector secret, or an error that names it and never its value. */
function secretOf(name: string, value: unknown): ConnectorSecret {
  const { authorization, origin, url, signingKey, path } = section(value) ?? {}
  if (url !== undefined) {
    if (typeof url !== 'string' || !/^(postgres|postgresql|sqlserver):/.test(url)) {
      throw new Error(`invalid connectorSecrets.${name}: url is a postgres or sqlserver URL`)
    }
    if (!URL.canParse(url) || authorization !== undefined || origin !== undefined) {
      throw new Error(`invalid connectorSecrets.${name}: a url secret holds only one valid url`)
    }
    return { url }
  }
  if (typeof origin !== 'string' || !URL.canParse(origin)) {
    throw new Error(`invalid connectorSecrets.${name}: it needs an origin URL`)
  }
  const held = Object.entries({ authorization, signingKey, path }).filter(
    ([, text]) => text !== undefined
  )
  if (held.length === 0 || held.some(([, text]) => typeof text !== 'string' || text === '')) {
    throw new Error(
      `invalid connectorSecrets.${name}: it needs authorization, signingKey or path, as text`
    )
  }
  if (typeof path === 'string' && !/^\/[^?#\s\\]*$/.test(path)) {
    throw new Error(
      `invalid connectorSecrets.${name}: path starts with / and holds no query or fragment`
    )
  }
  return { origin, ...(Object.fromEntries(held) as { readonly [key: string]: string }) }
}

/** The time zone of the organization, or an error that shows the form of its name. */
function zoneOf(name: string): string {
  if (!isTimeZone(name)) {
    throw new Error(
      `invalid timeZone: ${name}; write a name of the IANA list, such as America/New_York`
    )
  }
  return name
}

/** The schedule of the demo reset, or an error that shows the one form it has. */
function resetOf(value: string): string {
  if (value !== '' && demoResetTime(value) === undefined) {
    throw new Error(`invalid demo.reset: ${value}; write it as daily 04:00 UTC`)
  }
  return value
}

/** The minute of the UTC day that a schedule like `daily 04:00 UTC` names. */
export function demoResetTime(value: string): number | undefined {
  const [, hours, minutes] = /^daily ([01]\d|2[0-3]):([0-5]\d) UTC$/.exec(value) ?? []
  return hours === undefined ? undefined : Number(hours) * 60 + Number(minutes)
}

/** Whether something is on. A word that is neither is an error, so a typing error turns nothing on. */
function switchOf(value: unknown, field: string): boolean {
  const word = String(value).trim().toLowerCase()
  if (['true', '1', 'on', 'yes'].includes(word)) return true
  if (['false', '0', 'off', 'no'].includes(word)) return false
  throw new Error(`invalid ${field}: ${String(value)}; write true or false`)
}

/** Coerce a configuration number that may be zero, or name the field. */
function nonNegativeNumber(value: unknown, field: string): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`invalid ${field}: ${String(value)}`)
  }
  return number
}

/** Coerce a configuration number, or name the field. */
function positiveNumber(value: unknown, field: string): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`invalid ${field}: ${String(value)}`)
  }
  return number
}

/** The TOML shape, with the numeric fields as numbers. */
function tomlOf(config: Config): Record<string, unknown> {
  return {
    organization: config.organization,
    publicUrl: config.publicUrl,
    httpAddr: config.httpAddr,
    databaseUrl: config.databaseUrl,
    logLevel: config.logLevel,
    timeZone: config.timeZone,
    identity: { ...config.identity },
    demo: { ...config.demo },
    keycloak: { ...config.keycloak },
    session: { ...config.session },
    mail: { ...config.mail },
    directory: { ...config.directory },
    limits: { ...config.limits },
    agents: { ...config.agents },
    connectors: { ...config.connectors },
    files: { ...config.files },
    absence: { ...config.absence },
    connectorSecrets: { ...config.connectorSecrets },
  }
}
