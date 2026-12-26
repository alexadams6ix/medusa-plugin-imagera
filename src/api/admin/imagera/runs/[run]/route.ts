import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { IMAGERA } from "../../../../../modules/imagera"
import type ImageraService from "../../../../../modules/imagera/service"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const imagera: ImageraService = req.scope.resolve(IMAGERA)
  res.json({ run: await imagera.retrieveRun(req.params.run) })
}
