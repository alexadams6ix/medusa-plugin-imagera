import type { MedusaRequest } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

export type Product = { id: string; title: string; thumbnail: string | null; images: { id: string; url: string }[] }

export async function getProduct(req: MedusaRequest<unknown>): Promise<Product> {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({ entity: "product", fields: ["id", "title", "thumbnail", "images.id", "images.url"], filters: { id: req.params.id } })
  if (!data[0]) throw new MedusaError(MedusaError.Types.NOT_FOUND, "There is no such product.")
  return data[0] as Product
}
