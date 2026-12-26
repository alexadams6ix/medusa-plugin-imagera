import { MedusaError } from "@medusajs/framework/utils"
import { setTimeout as sleep } from "node:timers/promises"

const API = "https://api.imagera.ai/v1"
const TAKES = ["image/jpeg", "image/png", "image/webp"]
/** Busy: asking again can help. 409: the first try under the same number is still being accepted. */
const BUSY = [408, 409, 425, 429, 500, 502, 503, 504]

export type Options = {
  /** A key from https://platform.imagera.ai/keys */
  apiKey?: string
  /** A model that changes pictures. */
  model?: string
}

type Model = {
  name: string
  price_table?: { size?: string; usd?: number }[]
  input_schema: { properties: Record<string, { enum?: string[]; default?: string; maxLength?: number }> }
}

type Problem = { detail?: string; title?: string; retryable?: boolean; errors?: { path?: string; message: string }[] }

export type Run = { status: "running" | "done" | "failed"; urls: string[]; usd?: number; reason?: string }

const refuse = (message: string) => new MedusaError(MedusaError.Types.NOT_ALLOWED, message)

function explain(status: number | undefined, problem: Problem | undefined) {
  if (!status) return "Imagera cannot be reached. Try again in a moment."
  const fields = (problem?.errors ?? []).map(({ path, message }) => `${path?.replace(/^\//, "") ?? ""} ${message}`.trim())
  return [problem?.detail ?? problem?.title ?? `Imagera answered with status ${status}.`, ...fields].join(" ")
}

export default class ImageraService {
  private readonly model: string
  private offer?: Promise<Model>
  /** Photos that were sent already. Imagera keeps them for a week. */
  private readonly sent = new Map<string, { url: string; until: number }>()

  constructor(_: unknown, private readonly options: Options = {}) {
    this.model = options.model ?? "seedream-5-5-edit"
  }

  private async call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    if (!this.options.apiKey) {
      throw refuse("The Imagera API key is missing. Make one at https://platform.imagera.ai/keys and put it into the options of the plugin.")
    }
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(API + path, {
        method,
        headers: { authorization: `Bearer ${this.options.apiKey}`, "content-type": "application/json", "user-agent": "medusa-plugin-imagera", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      }).catch(() => undefined)
      if (response?.ok) return (await response.json()) as T
      const problem = (await response?.json().catch(() => undefined)) as Problem | undefined
      const canHelp = !response || (BUSY.includes(response.status) && problem?.retryable !== false)
      if (!canHelp || attempt === 4) throw refuse(explain(response?.status, problem))
      await sleep(1000 * 2 ** attempt)
    }
  }

  private read(): Promise<Model> {
    this.offer ??= this.call<Model>("GET", `/models/${encodeURIComponent(this.model)}`).catch((error) => {
      this.offer = undefined
      throw error
    })
    return this.offer
  }

  /** What the form offers: the shapes and sizes of the model, and the price of each size. */
  async retrieveOffer() {
    const { name, price_table: prices = [], input_schema: { properties } } = await this.read()
    return {
      name,
      shapes: { choices: properties.aspect_ratio?.enum ?? [], preset: properties.aspect_ratio?.default },
      sizes: {
        choices: (properties.size?.enum ?? []).map((size) => ({ size, usd: prices.find((row) => row.size === size)?.usd })),
        preset: properties.size?.default,
      },
    }
  }

  /** The photo may lie on a server that only this shop can reach, so it is sent along and not only its address. */
  private async send(address: string): Promise<string> {
    for (const [key, { until }] of this.sent) if (until < Date.now()) this.sent.delete(key)
    const known = this.sent.get(address)
    if (known) return known.url
    const photo = await fetch(address, { signal: AbortSignal.timeout(30_000) }).catch(() => undefined)
    if (!photo?.ok) throw refuse(`The photo cannot be opened: ${address}`)
    const type = photo.headers.get("content-type")?.split(";")[0] ?? ""
    if (!TAKES.includes(type)) throw refuse(`The photo has to be a JPEG, PNG or WebP. This one is ${type || "of an unknown type"}.`)
    const place = await this.call<{ url: string; upload_url: string; method: string; headers: Record<string, string> }>("POST", "/files", { content_type: type })
    const sent = await fetch(place.upload_url, { method: place.method, headers: place.headers, body: await photo.arrayBuffer() })
    if (!sent.ok) throw refuse("The photo could not be sent to Imagera. Try again in a moment.")
    this.sent.set(address, { url: place.url, until: Date.now() + 5 * 24 * 60 * 60 * 1000 })
    return place.url
  }

  /** Starts a run. `once` is the same for the same press of the button, so a press is paid once. */
  async startPhoto(input: { photo: string; scene: string; size?: string; shape?: string; once: string }): Promise<string> {
    const body = {
      prompt: `Show exactly the product from the picture: same shape, same colours, same labels and text on it. New scene: ${input.scene}`,
      image_urls: [await this.send(input.photo)],
      ...(input.size && { size: input.size }),
      ...(input.shape && { aspect_ratio: input.shape }),
    }
    const { request_id: id } = await this.call<{ request_id: string }>("POST", `/queue/${encodeURIComponent(this.model)}`, body, { "idempotency-key": input.once })
    return id
  }

  async retrieveRun(id: string): Promise<Run> {
    const path = `/queue/requests/${encodeURIComponent(id)}`
    const state = await this.call<{ status: string; cost?: { usd?: number }; error?: { message?: string } }>("GET", `${path}/status`)
    if (state.status === "FAILED" || state.status === "CANCELLED") {
      return { status: "failed", urls: [], reason: state.error?.message ?? "The run was stopped." }
    }
    if (state.status !== "COMPLETED") return { status: "running", urls: [] }
    const { images = [] } = await this.call<{ images?: { url: string }[] }>("GET", path)
    return { status: "done", urls: images.map(({ url }) => url), usd: state.cost?.usd }
  }
}
