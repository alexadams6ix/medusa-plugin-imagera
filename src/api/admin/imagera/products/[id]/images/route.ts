import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { updateProductsWorkflow, uploadFilesWorkflow } from "@medusajs/medusa/core-flows"
import { IMAGERA } from "../../../../../../modules/imagera"
import type ImageraService from "../../../../../../modules/imagera/service"
import { getProduct } from "../product"

/** Copies the pictures of a finished run into the shop's own files and adds them to the product. */
export async function POST(req: MedusaRequest<{ run?: string }>, res: MedusaResponse) {
  const product = await getProduct(req)
  const imagera: ImageraService = req.scope.resolve(IMAGERA)
  const { urls } = await imagera.retrieveRun(String(req.body.run))
  if (!urls.length) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This run has no finished photo.")

  const files = await Promise.all(urls.map(async (address, index) => {
    const answer = await fetch(address)
    if (!answer.ok) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "The finished photo cannot be opened. Try again in a moment.")
    const type = answer.headers.get("content-type")?.split(";")[0] ?? "image/png"
    const content = Buffer.from(await answer.arrayBuffer()).toString("base64")
    return { filename: `${product.id}-${req.body.run}-${index + 1}.${type.split("/")[1]}`, mimeType: type, content, access: "public" as const }
  }))
  const { result: saved } = await uploadFilesWorkflow(req.scope).run({ input: { files } })
  await updateProductsWorkflow(req.scope).run({
    input: {
      selector: { id: product.id },
      update: {
        images: [...product.images.map(({ id, url }) => ({ id, url })), ...saved.map(({ url }) => ({ url }))],
        ...(!product.thumbnail && { thumbnail: saved[0].url }),
      },
    },
  })
  res.json({ images: saved.map(({ url }) => url) })
}
