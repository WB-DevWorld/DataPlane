/**
 * What somebody probably wants who types a search, told by single words in it. A rule, not a measurement: "lamp" alone
 * may well come from a buyer. The first list that fits wins, so "how much is a lamp" is about buying.
 */
export const SIGNALS = {
  buy: ["price", "prices", "pricing", "cost", "costs", "how much", "buy", "buying", "purchase", "order", "for sale", "sale", "cheap", "cheaper", "cheapest", "affordable", "discount", "discounts", "deal", "deals", "offer", "offers", "promo", "wholesale", "delivery"],
  learn: ["how to", "how do", "how does", "how can", "how is", "what is", "what are", "what does", "why", "which", "meaning", "definition", "vs", "versus", "difference", "differences", "compare", "comparison", "review", "reviews", "guide", "tutorial", "manual", "instructions", "ideas", "types of", "uses of", "benefits"],
  find: ["near me", "near", "nearby", "nearest", "where", "shop", "shops", "store", "stores", "dealer", "dealers", "supplier", "suppliers", "showroom", "location", "directions", "address", "opening hours", "open now", "contact", "phone number"],
} as const
/** name: they typed our own name (OWN_NAMES). other: none of the words is in it. */
export const INTENTS = ["buy", "find", "learn", "name", "other"] as const
export type Intent = (typeof INTENTS)[number]
export const RULE = "Sorted by the words in each search. That is a rule and not a measurement: most people don't type what they are after."

/** Small letters, and one space for everything that is no letter or digit, so that "T-Shirt" and "t shirt" are the same. The same in SQL and here. */
const plain = (x: string) => `trim(regexp_replace(lower(translate(${x}, '''’', '')), '[^[:alnum:]]+', ' ', 'g'))`
const plainly = (x: string) => x.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
/** Also written as one word, as in a web address. */
const ownNames = () => [...new Set((process.env.OWN_NAMES ?? "").split(",").map(plainly).filter(Boolean).flatMap((x) => [x, x.replaceAll(" ", "")]))]

/**
 * Parts of a statement that end in `kinds`: the rows of `from`, which has a column `word`, with intent and brand. The brands
 * stand in one map by their first word, because Postgres can't guess how many words fit and would compare all with all.
 */
export function kindsOf(from: string, $: (v: unknown) => string) {
  const own = ownNames(), list = (words: readonly string[]) => `array[${words.map((w) => `'${w}'`).join(", ")}]`
  // Single words by comparing lists, phrases by looking inside: ten times faster than one long pattern.
  const has = (words: readonly string[]) => { const one = words.filter((w) => !w.includes(" ")), more = words.filter((w) => w.includes(" ")).map((w) => `% ${w} %`); return [...(one.length ? [`parts && ${list(one)}`] : []), ...(more.length ? [`said like any (${list(more)})`] : [])].join(" or ") }
  return `said as materialized (select w.*, ' ' || bare || ' ' as said, string_to_array(bare, ' ') as parts from (select *, ${plain("word")} as bare from ${from}) w),
      brands as materialized (select jsonb_object_agg(first, list) as map from (select split_part(plain, ' ', 1) as first, jsonb_agg(jsonb_build_array(plain, brand)) as list from (select brand, ${plain("brand")} as plain from (select distinct brand from facts.products where brand is not null) b) b where length(plain) > 1 and plain ~ '[[:alpha:]]' group by 1) b),
      kinds as materialized (select said.*, (select b ->> 1 from unnest(parts) one cross join lateral jsonb_array_elements((select map from brands) -> one) b where strpos(said, ' ' || (b ->> 0) || ' ') > 0 order by length(b ->> 0) desc, b ->> 1 limit 1) as brand,
        case ${own.length ? `when said like any (${$(own.map((x) => `% ${x} %`))}::text[]) then 'name' ` : ""}${Object.entries(SIGNALS).map(([intent, words]) => `when ${has(words)} then '${intent}'`).join(" ")} else 'other' end as intent from said)`
}
