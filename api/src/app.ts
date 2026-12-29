import "reflect-metadata"
import { NestFactory } from "@nestjs/core"
import type { NestExpressApplication } from "@nestjs/platform-express"
import express from "express"
import { checkSettings } from "./access/session.js"
import { AppModule } from "./app.module.js"

/** The whole server, ready to listen. The tests start the same one. */
export async function makeApp(logger: ("error" | "warn")[] | false = ["error", "warn"]) {
  checkSettings()
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger })
  app.disable("x-powered-by")
  // Postgres can't hold this character, and no real question has it.
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => { if (/%00|\0/.test(req.url)) res.status(400).json({ statusCode: 400, message: "This address holds a character that can't be used." }); else next() })
  // A signature stands for the very bytes that came, so a call from another system is read here, before anything else reads it.
  app.use("/hooks", express.raw({ type: () => true, limit: "1mb", inflate: false }))
  // An uploaded file, and a large change to a working list, are read by their own address, and only once it is known who sends them.
  app.useBodyParser("json", { limit: "1mb", type: (req) => !/^\/uploads\?|^\/workbench\/lists\/\d+\/save$/.test((req as express.Request).url) && /json/i.test(req.headers["content-type"] ?? "") })
  app.use((_: express.Request, res: express.Response, next: express.NextFunction) => { res.setHeader("cache-control", "private, no-store"); res.setHeader("x-content-type-options", "nosniff"); next() })
  return app
}
