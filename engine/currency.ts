// FM-1, DF-1, I6, ADR 0033: the currency of a money field. An amount is a
// number on the log, and the definition says what it counts. The list of ISO
// 4217 stands here, so that two servers agree on it.

const CODES: ReadonlySet<string> = new Set(
  `AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD
  CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD
  GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD
  KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO
  NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE
  SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VED VES VND
  VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG`.split(/\s+/)
)

/** The currencies whose smallest unit is not a hundredth. */
const DIGITS: Readonly<Record<string, number>> = {
  ...Object.fromEntries(
    'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'
      .split(' ')
      .map((code) => [code, 0])
  ),
  ...Object.fromEntries('BHD IQD JOD KWD LYD OMR TND'.split(' ').map((code) => [code, 3])),
}

/** Read the optional currency of a money field (FM-1); no other control has one. */
export function readCurrency(body: unknown, key: string, control: unknown): string | undefined {
  if (body === undefined) return undefined
  if (control !== 'money') {
    throw new Error(`flow definition: only a money field has a currency, and ${key} is none (FM-1)`)
  }
  if (typeof body !== 'string' || !CODES.has(body)) {
    throw new Error(
      `flow definition: the currency of ${key} must be a code of ISO 4217, such as USD (FM-1)`
    )
  }
  return body
}

/** An amount in words that need no symbol: `USD 12,500.00`. Without a currency it is the number. */
export function moneyText(amount: number, currency: string | undefined): string {
  const digits = currency === undefined ? (amount % 1 === 0 ? 0 : 2) : (DIGITS[currency] ?? 2)
  const [whole = '', part] = Math.abs(amount).toFixed(digits).split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',')
  const text = `${amount < 0 ? '-' : ''}${grouped}${part === undefined ? '' : `.${part}`}`
  return currency === undefined ? text : `${currency} ${text}`
}
