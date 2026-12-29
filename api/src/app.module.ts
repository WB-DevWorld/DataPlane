import { Module } from "@nestjs/common"
import { APP_GUARD } from "@nestjs/core"
import { Actions } from "./access/actions.js"
import { Guard } from "./access/guard.js"
import { PeopleController } from "./access/people.controller.js"
import { Sessions } from "./access/session.js"
import { SignInController } from "./access/sign-in.controller.js"
import { Database } from "./base/database.js"
import { INSIGHT } from "./insight/index.js"
import { HooksController } from "./intake/hooks.controller.js"
import { Runner } from "./intake/runner.js"
import { SourcesController } from "./intake/sources.controller.js"
import { UploadsController } from "./intake/uploads.controller.js"
import { WORKBENCH } from "./workbench/index.js"

@Module({
  controllers: [SignInController, PeopleController, UploadsController, SourcesController, HooksController, ...INSIGHT, ...WORKBENCH],
  providers: [Database, Sessions, Actions, Runner, { provide: APP_GUARD, useClass: Guard }],
})
export class AppModule {}
