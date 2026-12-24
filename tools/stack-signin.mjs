#!/usr/bin/env node
// Sign in and out through the running Compose stack in a real browser: the
// password page Keycloak shows, the session the server makes, and the sign-out
// that ends both.
//
// Usage: node tools/stack-signin.mjs <email> <password> [server URL]

import { chromium } from 'playwright'

const [email, password, url = 'http://localhost:8080'] = process.argv.slice(2)
if (email === undefined || password === undefined) {
  console.error('usage: node tools/stack-signin.mjs <email> <password> [server URL]')
  process.exit(2)
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(30_000)
  // The account button opens a menu, and the menu holds the sign-out.
  const account = page.locator('[data-account]').first()
  const passwordField = page.locator('input[name="password"]')

  // The product may show its own page first, whose one button leads to Keycloak.
  const own = page.locator('[data-sign-in]')
  const toPassword = async () => {
    await passwordField.or(own).first().waitFor()
    if ((await own.count()) > 0) await own.click()
    await passwordField.waitFor()
  }

  await page.goto(url)
  await toPassword()
  await page.locator('input[name="username"]').fill(email)
  await passwordField.fill(password)
  await page.getByRole('button', { name: 'Sign In' }).click()
  await account.waitFor()
  const session = await page.request.get(`${url}/api/v1/session`)
  if (!session.ok()) throw new Error(`no session after sign-in: ${session.status()}`)
  console.log(`signed in as ${email}`)

  await account.click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  // The product says that the person is signed out, and leads to the sign-in.
  await page.getByRole('heading', { name: 'You are signed out' }).waitFor()
  const after = await page.request.get(`${url}/api/v1/session`)
  if (after.status() !== 401) throw new Error(`a session survived sign-out: ${after.status()}`)
  // The password page again proves that Keycloak ended its session too; a
  // live one would sign the browser straight back in.
  await page.getByRole('link', { name: 'Sign in' }).click()
  await toPassword()
  console.log('signed out')
} finally {
  await browser.close()
}
