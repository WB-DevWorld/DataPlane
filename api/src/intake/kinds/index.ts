import type { Connector } from "../connector.js"
import { analytics } from "./analytics.js"
import { cloudflare } from "./cloudflare.js"
import { database } from "./database.js"
import { erpnext } from "./erpnext.js"
import { files } from "./files.js"
import { googleAds } from "./google-ads.js"
import { jsonFeed } from "./json-feed.js"
import { merchantCenter } from "./merchant-center.js"
import { metaAds } from "./meta-ads.js"
import { searchConsole } from "./search-console.js"
import { umamiVisits } from "./umami.js"
import { woocommerce } from "./woocommerce.js"
import { xmlFeed } from "./xml-feed.js"

/** Every kind of source the application knows. A new one: its file here in kinds/, and its name in this list. */
export const KINDS: Connector[] = [woocommerce, erpnext, searchConsole, analytics, googleAds, merchantCenter, metaAds, cloudflare, umamiVisits, database, jsonFeed, xmlFeed, files]
export const kindOf = (kind: string) => KINDS.find((k) => k.kind === kind)
