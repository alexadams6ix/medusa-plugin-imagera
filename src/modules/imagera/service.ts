import { MedusaError } from "@medusajs/framework/utils"
import { setTimeout as sleep } from "node:timers/promises"

const API = "https://api.imagera.ai/v1"
/** Busy: asking again can help. 409: the first try under the same number is still being accepted. */
const BUSY = [408, 409, 425, 429, 500, 502, 503, 504]
const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
/** Stands in for a photo where none is opened: when asking for a price, and in runs with a test key, which cannot send files. */
const ANY_PHOTO = "https://raw.githubusercontent.com/alexadams6ix/medusa-plugin-imagera/main/tests/product-photo.jpg"

export type Options = {
  /** A key from https://platform.imagera.ai/keys */
  apiKey?: string
  /** A model that takes a prompt and pictures. */
  model?: string
  /** Let another server finish a photo when the first one fails, also at a higher price than the one on the button. */
  backupServers?: boolean
}

type Setting = { enum?: string[]; default?: string }
type Model = { name: string; input_schema: { properties: Record<string, Setting> } }
type Problem = { detail?: string; title?: string; retryable?: boolean; errors?: { path?: string; message: string }[] }
type Wish = { photo: string; scene: string; size?: string; shape?: string }

export type Offer = {
  name: string
  /** With a test key nothing is charged and every photo is the same sample. */
  isTest: boolean
  shapes: { choices: string[]; preset?: string }
  sizes: { setting?: string; choices: { size: string; usd?: number }[]; preset?: string }
  /** The price, for a model without sizes. */
  usd?: number
}
export type Run = { status: "running" | "done" | "failed"; urls: string[]; usd?: number; reason?: string }

const refuse = (message: string) => new MedusaError(MedusaError.Types.NOT_ALLOWED, message)

function explain(status: number | undefined, problem: Problem | undefined) {
  if (!status) return "Imagera cannot be reached. Try again in a moment."
  const fields = (problem?.errors ?? []).map(({ path, message }) => `${path?.replace(/^\//, "") ?? ""} ${message}`.trim())
  return [problem?.detail ?? problem?.title ?? `Imagera answered with status ${status}.`, ...fields].join(" ")
}

/** By its first bytes, since not every file store names the type. */
function typeOf(photo: Buffer) {
  if (photo.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg"
  if (photo.subarray(1, 4).toString("latin1") === "PNG") return "image/png"
  if (photo.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp"
  throw refuse("The photo has to be a JPEG, PNG or WebP.")
}

export default class ImageraService {
  private readonly model: string
  private readonly isTest: boolean
  private offer?: { value: Promise<Offer>; until: number }
  /** Photos that were sent already. Imagera keeps them for a week. */
  private readonly sent = new Map<string, { url: string; until: number }>()

  constructor(_: unknown, private readonly options: Options = {}) {
    this.model = encodeURIComponent(options.model ?? "seedream-5-5-edit")
    this.isTest = Boolean(options.apiKey?.startsWith("ima_sk_test_"))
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

  /** The same for the price and for the run, so the price on the button is the price of the run. */
  private request({ photo, scene, size, shape }: Wish, setting?: string) {
    // "On a table." becomes "This product on a table. Match its ..."
    const place = scene.charAt(0).toLowerCase() + scene.slice(1).replace(/[.\s]+$/, "")
    return {
      prompt: `This product ${place}. Match its shape, proportions, colors, materials and label text exactly. Show it once and add no other text.`,
      image_urls: [photo],
      ...(setting && size && { [setting]: size }),
      ...(shape && { aspect_ratio: shape }),
      backup_servers: this.options.backupServers ?? false,
    }
  }

  private async readOffer(): Promise<Offer> {
    const { name, input_schema: { properties } } = await this.call<Model>("GET", `/models/${this.model}`)
    const setting = ["size", "resolution"].find((key) => properties[key]?.enum)
    const sizes = setting ? properties[setting] : undefined
    const priceOf = async (size?: string) => {
      if (this.isTest) return undefined
      const { usd } = await this.call<{ usd: number }>("POST", `/estimate/${this.model}`, this.request({ photo: ANY_PHOTO, scene: "On a table", size }, setting))
      return usd
    }
    return {
      name,
      isTest: this.isTest,
      shapes: { choices: properties.aspect_ratio?.enum ?? [], preset: properties.aspect_ratio?.default },
      sizes: {
        setting,
        choices: await Promise.all((sizes?.enum ?? []).map(async (size) => ({ size, usd: await priceOf(size) }))),
        preset: sizes?.default,
      },
      usd: sizes ? undefined : await priceOf(),
    }
  }

  /** What the form offers: the shapes and sizes of the model, and the price of each size. */
  async retrieveOffer(): Promise<Offer> {
    if (!this.offer || this.offer.until < Date.now()) {
      const offer = { value: this.readOffer(), until: Date.now() + 10 * MINUTE }
      this.offer = offer
      offer.value.catch(() => (this.offer = undefined))
    }
    return this.offer.value
  }

  /** The photo may lie on a server that only this shop can reach, so the file is sent and not only its address. */
  private async send(address: string): Promise<string> {
    if (this.isTest) return ANY_PHOTO
    for (const [key, { until }] of this.sent) if (until < Date.now()) this.sent.delete(key)
    const known = this.sent.get(address)
    if (known) return known.url
    const answer = await fetch(address, { signal: AbortSignal.timeout(30_000) }).catch(() => undefined)
    if (!answer?.ok) throw refuse(`The photo cannot be opened: ${address}`)
    const photo = Buffer.from(await answer.arrayBuffer())
    const place = await this.call<{ url: string; upload_url: string; method: string; headers: Record<string, string> }>("POST", "/files", { content_type: typeOf(photo) })
    const put = await fetch(place.upload_url, { method: place.method, headers: place.headers, body: photo }).catch(() => undefined)
    if (!put?.ok) throw refuse("The photo could not be sent to Imagera. Try again in a moment.")
    this.sent.set(address, { url: place.url, until: Date.now() + 5 * DAY })
    return place.url
  }

  /** Starts a run. `once` is the same for the same press of the button, so a press is paid once. */
  async startPhoto({ once, ...wish }: Wish & { once: string }): Promise<string> {
    const { sizes: { setting } } = await this.retrieveOffer()
    const request = this.request({ ...wish, photo: await this.send(wish.photo) }, setting)
    const { request_id: id } = await this.call<{ request_id: string }>("POST", `/queue/${this.model}`, request, { "idempotency-key": once })
    return id
  }

  async retrieveRun(id: string): Promise<Run> {
    const path = `/queue/requests/${encodeURIComponent(id)}`
    const { status, cost, error } = await this.call<{ status: string; cost?: { usd?: number }; error?: { message?: string } }>("GET", `${path}/status`)
    if (status === "FAILED" || status === "CANCELLED") {
      return { status: "failed", urls: [], usd: cost?.usd, reason: error?.message ?? "The run was stopped." }
    }
    if (status !== "COMPLETED") return { status: "running", urls: [] }
    const { images = [] } = await this.call<{ images?: { url: string }[] }>("GET", path)
    return { status: "done", urls: images.map(({ url }) => url), usd: cost?.usd }
  }
}
