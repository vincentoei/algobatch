import type { ExistingModule } from "./library.cjs"

export function moduleKey({ source, id }: Pick<ExistingModule, "source" | "id">) {
  return source + ":" + id
}
