// Turns compose.yaml into one file that a Dokploy "Compose" service can run by itself: finished images, the scripts written
// into it, and fixed network ranges, because a shared server may have no free ones left.
//   node deploy/for-dokploy.mjs <api image@digest> <web image@digest> [open|closed] [staging|production]  > compose.yml
// Without "open" nothing can reach it from outside. With it, the server's proxy (Traefik) leads HOST_NAME to `web`.
import { readFileSync } from "node:fs"

const [api, web, door = "closed", place = "staging"] = process.argv.slice(2), open = door === "open", exact = /^ghcr\.io\/[a-z0-9/._-]+@sha256:[0-9a-f]{64}$/
if (!exact.test(api ?? "") || !exact.test(web ?? "") || !["open", "closed"].includes(door) || !["staging", "production"].includes(place)) throw new Error("Give both images with their digests, then open or closed, then staging or production.")
const file = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
let text = file("../compose.yaml").replace(/^#.*\n/gm, "")
/** Every replacement must hit exactly once, so a change in compose.yaml can't pass unseen. */
const put = (old, fresh) => {
  if (text.split(old).length !== 2) throw new Error(`Not there exactly once: ${old}`)
  text = text.replace(old, () => fresh)
}
const cut = (line) => put(line, "")
cut("name: data-platform\n")
put("image: ${API_IMAGE:-data-platform-api}\n    build: { context: ., target: api }", `image: ${api}`)
put("image: ${WEB_IMAGE:-data-platform-web}\n    build: { context: ., target: web }", `image: ${web}`)
cut('    ports: ["${WEB_LISTEN:-127.0.0.1:3000}:3000"]\n')
const copies = /\$\{COPIES_IMAGE:-([^}]+)\}/.exec(text)
if (!exact.test(copies?.[1] ?? "")) throw new Error("The image for copies needs its digest.")
put(copies[0], copies[1])
put("COPIES_NAME: here/", `COPIES_NAME: ${place}/`)
put(', "./deploy/login.sh:/docker-entrypoint-initdb.d/login.sh:ro"]', "]\n    configs: [{ source: login, target: /docker-entrypoint-initdb.d/login.sh, mode: 0444 }]")
put(', "./deploy/backup.sh:/backup.sh:ro"]', "]\n    configs: [{ source: backup, target: /backup.sh, mode: 0444 }]")
put("  inside: { internal: true }\n  out: {}", `  inside: { internal: true, ipam: { config: [{ subnet: "\${INSIDE_RANGE:-10.213.51.0/28}" }] } }
  out: { ipam: { config: [{ subnet: "\${OUT_RANGE:-10.213.52.0/28}" }] } }`)
// `web` also stands on the proxy's network, where another team may have an "api" of its own. It must never ask that one.
put('    environment: { API_URL: "http://api:4100" }\n', '    environment: { API_URL: "http://data-platform-api:4100" }\n')
put("      WORKER: inside\n      NODE_OPTIONS: --max-old-space-size=1024\n    networks: [inside, out]\n", "      WORKER: inside\n      NODE_OPTIONS: --max-old-space-size=1024\n    networks: { inside: { aliases: [data-platform-api] }, out: {} }\n")
if (open) {
  // The same for our own "web".
  put("  web:\n", "  data-platform-web:\n")
  put('    environment: { API_URL: "http://data-platform-api:4100" }\n    networks: [inside, out]', `    environment: { API_URL: "http://data-platform-api:4100" }
    networks: [inside, out, dokploy-network]
    labels:
${["enable=true", "docker.network=dokploy-network", "http.routers.data-platform.rule=Host(`${HOST_NAME:?missing}`)", "http.routers.data-platform.entrypoints=websecure",
    "http.routers.data-platform.tls.certresolver=letsencrypt", "http.routers.data-platform.service=data-platform", "http.services.data-platform.loadbalancer.server.port=3000"].map((l) => `      - ${JSON.stringify(`traefik.${l}`)}`).join("\n")}`)
  text = text.trimEnd() + "\n  dokploy-network: { external: true }\n"
}
// A setting that the copies don't keep would be missing on the day a new server needs it.
for (const [, name] of text.matchAll(/\$\{([A-Z_]+)/g)) if (!name.startsWith("COPIES_") && !text.includes(`KEEP_${name}: `)) throw new Error(`The copies elsewhere don't keep ${name}.`)
// Compose reads "$" in these as a setting of its own, unless it is written twice.
const script = (name, path) => `  ${name}:\n    content: |\n${file(path).trimEnd().replaceAll("$", "$$$$").split("\n").map((l) => (l ? `      ${l}` : "")).join("\n")}\n`
process.stdout.write(`# Made by deploy/for-dokploy.mjs. Don't change it here.\n${text.trimEnd()}\nconfigs:\n${script("login", "./login.sh")}${script("backup", "./backup.sh")}`)
