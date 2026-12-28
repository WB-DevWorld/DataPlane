import { z } from "zod"

const day = z.iso.date()
export const ReadingShape = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/).optional(), channel: z.enum(["till", "online"]).optional(), property: z.string().trim().min(1).max(200).optional(), below: z.string().trim().regex(/^\/[^\s?#]*$/, "Begin with a slash, such as /shop").max(200).optional(), span: z.enum(["day", "month", "period"]).optional(),
  dates: z.enum(["day first", "month first"]).optional(), counted: z.array(z.string().max(60)).max(60).optional(), first_day: day.optional(), last_day: day.optional(),
})
