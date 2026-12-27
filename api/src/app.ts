import "reflect-metadata"
import { NestFactory } from "@nestjs/core"
import type { NestExpressApplication } from "@nestjs/platform-express"
import express from "express"
import { checkSettings } from "./access/session.js"
import { AppModule } from "./app.module.js"
import { MOST_BYTES } from "./intake/files.js"

/** The whole server, ready to listen. The tests start the same one. */
export async function makeApp(logger: ("error" | "warn")[] | false = ["error", "warn"]) {
  checkSettings()
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger })
  app.disable("x-powered-by")
  app.use("/uploads", (req: express.Request, res: express.Response, next: express.NextFunction) => (req.method === "POST" && req.path === "/" ? express.raw({ type: () => true, limit: MOST_BYTES })(req, res, next) : next()))
  app.useBodyParser("json", { limit: "1mb" })
  app.use((_: express.Request, res: express.Response, next: express.NextFunction) => { res.setHeader("cache-control", "private, no-store"); res.setHeader("x-content-type-options", "nosniff"); next() })
  return app
}
