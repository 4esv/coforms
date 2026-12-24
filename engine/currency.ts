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

/** The controls that hold amounts: a money field, and the rows of a table with a price or a value in them. */
const HOLDS_AMOUNTS: ReadonlySet<unknown> = new Set(['money', 'repeating'])

/** Read the optional currency of a field that holds amounts (FM-1); no other control has one. */
export function readCurrency(body: unknown, key: string, control: unknown): string | undefined {
  if (body === undefined) return undefined
  if (!HOLDS_AMOUNTS.has(control)) {
    throw new Error(
      `flow definition: only a money field and the rows of a table have a currency, and ${key} is neither (FM-1)`
    )
  }
  if (typeof body !== 'string' || !CODES.has(body)) {
    throw new Error(
      `flow definition: the currency of ${key} must be a code of ISO 4217, such as USD (FM-1)`
    )
  }
  return body
}
