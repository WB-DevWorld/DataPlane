import { BadRequestException, HttpException, type PipeTransform } from "@nestjs/common"
import type { z } from "zod"

/** Said to the person in these very words. */
export class Refused extends HttpException { constructor(status: number, readonly words: string) { super({ error: words }, status) } }
export function refuse(words: string, status = 400): never { throw new Refused(status, words) }

/** What came must have this shape. The answer names the field and never repeats what was in it. */
export class Shape<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly shape: T) {}
  transform(given: unknown): z.output<T> {
    const read = this.shape.safeParse(given)
    if (!read.success) throw new BadRequestException({ error: `Not what belongs here: ${read.error.issues.slice(0, 3).map((i) => i.path.slice(0, 3).join(".") || "the whole").join(", ")}` })
    return read.data
  }
}
