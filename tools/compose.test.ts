import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// The check of issue #97: the local Compose stack and its two test realms.
// The engine does not exist in 0.1.0, so the stack cannot run yet, and the
// check verifies the stack configuration.

const repo = join(import.meta.dirname, '..')
const composeFile = join(repo, 'deploy', 'compose.yaml')
const demoFile = join(repo, 'deploy', 'compose.demo.yaml')
const realms = join(repo, 'deploy', 'keycloak', 'realms')

function docker(args: string[]) {
  return spawnSync('docker', args, { encoding: 'utf8' })
}

test('#97 the Compose stack validates and brokers AD and Entra ID', () => {
  expect(existsSync(composeFile), 'deploy/compose.yaml exists').toBe(true)

  const version = docker(['compose', 'version'])
  if (version.error !== undefined || version.status !== 0) {
    // Docker is not installed: the file must still be non-empty YAML.
    expect(readFileSync(composeFile, 'utf8').length).toBeGreaterThan(0)
  } else {
    const config = docker(['compose', '-f', composeFile, 'config', '-q'])
    expect(config.status, `${config.stdout}\n${config.stderr}`).toBe(0)
  }

  for (const realm of ['ad-realm.json', 'entra-realm.json']) {
    const path = join(realms, realm)
    expect(existsSync(path), `${realm} exists`).toBe(true)
    expect(() => JSON.parse(readFileSync(path, 'utf8'))).not.toThrow()
  }
}, 30_000)

// Issue #291, ID-7: the demo runs without Keycloak and listens on this machine
// only, because everyone who reaches it can act as anyone.
test('#291 the demo stack has no Keycloak and publishes on loopback only', () => {
  const text = readFileSync(demoFile, 'utf8')
  expect(text).toContain('COFORMS_IDENTITY_PROVIDER: demo')
  expect(text).not.toMatch(/image:.*keycloak/)
  const published = [...text.matchAll(/^\s+- "([^"]*:\d+)"$/gm)].map((match) => match[1])
  expect(published.length).toBeGreaterThan(0)
  for (const port of published) expect(port).toMatch(/^127\.0\.0\.1:/)

  const version = docker(['compose', 'version'])
  if (version.error !== undefined || version.status !== 0) return
  const config = docker(['compose', '-f', demoFile, 'config', '-q'])
  expect(config.status, `${config.stdout}\n${config.stderr}`).toBe(0)
}, 30_000)

// DE-2, AG-1: the table of the deployment page is what an operator goes by. A
// setting that Compose does not hand to a container would change nothing, and
// `COFORMS_AGENTS=false` would leave every key working.
test('DE-2 every setting that the deployment page names reaches a container of the stack', () => {
  const page = readFileSync(join(repo, 'docs', 'deployment.md'), 'utf8')
  const section = page.slice(page.indexOf('## Docker Compose'), page.indexOf('## The demo'))
  const named = [...section.matchAll(/^\| (`[^|]*`) \|/gm)].flatMap(([, cell]) =>
    [...cell.matchAll(/`([A-Z_]+)`/g)].map(([, name]) => name)
  )
  expect(named.length).toBeGreaterThan(20)
  const text = readFileSync(composeFile, 'utf8')
  expect(named.filter((name) => !text.includes(`\${${name}:-`))).toEqual([])
})
