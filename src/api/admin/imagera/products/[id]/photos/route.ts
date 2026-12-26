import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { IMAGERA } from "../../../../../../modules/imagera"
import type ImageraService from "../../../../../../modules/imagera/service"
import { getProduct } from "../product"

type Body = { photo?: string; scene?: string; size?: string; shape?: string; once?: string }

/** Makes a new photo out of one of the product's photos. */
export async function POST(req: MedusaRequest<Body>, res: MedusaResponse) {
  const { photo, scene, size, shape, once } = req.body
  const product = await getProduct(req)
  // Only photos of this product: the server opens the address, and must not open just any address.
  if (!photo || ![product.thumbnail, ...product.images.map(({ url }) => url)].includes(photo)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Choose one of the photos of this product.")
  }
  if (!scene?.trim() || !once) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Describe the scene first.")
  const imagera: ImageraService = req.scope.resolve(IMAGERA)
  res.status(202).json({ id: await imagera.startPhoto({ photo, scene: scene.trim(), size, shape, once }) })
}
