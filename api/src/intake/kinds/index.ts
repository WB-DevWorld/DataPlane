import type { Connector } from "../connector.js"
import { cloudflare } from "./cloudflare.js"
import { erpnext } from "./erpnext.js"
import { files } from "./files.js"
import { jsonFeed } from "./json-feed.js"
import { searchConsole } from "./search-console.js"
import { umamiVisits } from "./umami.js"
import { woocommerce } from "./woocommerce.js"

/** Every kind of source the application knows. A new one: its file here in kinds/, and its name in this list. */
export const KINDS: Connector[] = [woocommerce, erpnext, searchConsole, cloudflare, umamiVisits, jsonFeed, files]
export const kindOf = (kind: string) => KINDS.find((k) => k.kind === kind)
