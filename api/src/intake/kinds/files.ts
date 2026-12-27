import type { Connector } from "../connector.js"

/** Files people upload. Reading them is done in uploads.ts, because a person looks at each file before it is stored. */
export const files: Connector = {
  kind: "files", name: "Uploaded files", about: "CSV, Excel or JSON files, such as an old export or a list of cost prices.", group: "Files and other", shop: true, settings: [], offers: [],
  test: async () => "Ready for files.",
  async *pull() { /* nothing to fetch */ },
}
