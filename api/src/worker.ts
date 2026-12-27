import "reflect-metadata"
import { NestFactory } from "@nestjs/core"
import { AppModule } from "./app.module.js"
import { Runner } from "./intake/runner.js"
import { work } from "./work.js"

const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] })
let going = true
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => { going = false })
await work(app.get(Runner), () => going)
await app.close()
