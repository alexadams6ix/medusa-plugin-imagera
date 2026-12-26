import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types"
import Medusa from "@medusajs/js-sdk"
import { Button, Container, Heading, Label, Select, Text, Textarea, clx, toast } from "@medusajs/ui"
import { useEffect, useRef, useState } from "react"
import type { Offer, Run } from "../../modules/imagera/service"

const sdk = new Medusa({ baseUrl: __BACKEND_URL__ || "/", auth: { type: "session" } })

type Made = Run & { id: string; scene: string }

/** All digits of the price, and at least the cents: $0.0448, $0.056, $0.50 */
const dollars = (usd?: number) => (usd ? `$${usd.toFixed(4).replace(/0{1,2}$/, "")}` : "")
const words = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.")

type ChoiceProps = { label: string; value?: string; onChange: (value: string) => void; rows: { value: string; text: string }[] }

const Choice = ({ label, value, onChange, rows }: ChoiceProps) => (
  <div className="flex flex-1 flex-col gap-y-2">
    <Label size="small" weight="plus">{label}</Label>
    <Select value={value} onValueChange={onChange}>
      <Select.Trigger aria-label={label}><Select.Value /></Select.Trigger>
      <Select.Content>
        {rows.map((row) => <Select.Item key={row.value} value={row.value}>{row.text}</Select.Item>)}
      </Select.Content>
    </Select>
  </div>
)

type CardProps = { made: Made; isTest: boolean; adding: boolean; onChange: (run: Run) => void; onAdd: () => void; onDiscard: () => void }

/** One new photo. It asks by itself how far it is. */
const Card = ({ made: { id, scene, status, urls, usd, reason }, isTest, adding, onChange, onAdd, onDiscard }: CardProps) => {
  useEffect(() => {
    if (status !== "running") return
    let over = false
    const follow = async () => {
      // One lost answer is no reason to give up on a photo that is being made.
      for (let lost = 0, problem = ""; ; ) {
        await new Promise((done) => setTimeout(done, 2500))
        if (over) return
        const next = await sdk.client.fetch<{ run: Run }>(`/admin/imagera/runs/${encodeURIComponent(id)}`).then(({ run }) => run, (error) => {
          problem = words(error)
        })
        if (over) return
        lost = next ? 0 : lost + 1
        if (next && next.status !== "running") return onChange(next)
        if (lost === 5) return onChange({ status: "failed", urls: [], reason: `${problem} The photo may still be finished: look at platform.imagera.ai/requests.` })
      }
    }
    void follow()
    return () => {
      over = true
    }
  }, [id, status])

  return (
    <li className="flex min-w-48 flex-col gap-y-2">
      {status === "done" && urls.map((url) => (
        <a key={url} href={url} target="_blank" rel="noreferrer">
          <img src={url} alt={`New photo: ${scene}`} className="h-48 rounded-lg" />
        </a>
      ))}
      {status !== "done" && (
        <div className="bg-ui-bg-subtle flex h-48 w-48 items-center justify-center rounded-lg p-4 text-center" role="status">
          <Text size="small" className={status === "failed" ? "text-ui-fg-error" : "text-ui-fg-subtle animate-pulse"}>
            {status === "failed" ? reason : "Being made. You can leave this page."}
          </Text>
        </div>
      )}
      {status !== "running" && (
        <>
          <Text size="xsmall" className="text-ui-fg-subtle">{isTest ? "A sample, nothing charged" : usd ? `${dollars(usd)} charged` : "Nothing charged"}</Text>
          <div className="flex gap-x-2">
            {status === "done" && <Button size="small" variant="secondary" onClick={onAdd} isLoading={adding}>Add to product</Button>}
            <Button size="small" variant="transparent" onClick={onDiscard} disabled={adding}>Discard</Button>
          </div>
        </>
      )}
    </li>
  )
}

const NewPhotos = ({ product }: { product: AdminProduct }) => {
  const photos = [...new Set([product.thumbnail, ...(product.images ?? []).map(({ url }) => url)])].filter((url): url is string => Boolean(url))
  const place = `medusa-plugin-imagera:${product.id}`
  const [offer, setOffer] = useState<Offer>()
  const [problem, setProblem] = useState("")
  const [photo, setPhoto] = useState(photos[0])
  const [scene, setScene] = useState("")
  const [shape, setShape] = useState<string>()
  const [size, setSize] = useState<string>()
  const [starting, setStarting] = useState(false)
  const [adding, setAdding] = useState("")
  // New photos that are not in the product yet. They are still here when somebody comes back to the page.
  const [made, setMade] = useState<Made[]>(() => JSON.parse(localStorage.getItem(place) ?? "[]"))
  // When the answer to a press gets lost and the button is pressed again, the same number makes sure that it is paid once.
  const once = useRef<{ wish: string; id: string } | undefined>(undefined)

  useEffect(() => {
    sdk.client.fetch<{ offer: Offer }>("/admin/imagera").then(({ offer }) => {
      setOffer(offer)
      setShape(offer.shapes.preset)
      setSize(offer.sizes.preset)
    }, (error) => setProblem(words(error)))
  }, [])

  useEffect(() => localStorage.setItem(place, JSON.stringify(made)), [made, place])

  const make = async () => {
    const wish = JSON.stringify([photo, scene, size, shape])
    if (once.current?.wish !== wish) once.current = { wish, id: crypto.randomUUID() }
    setStarting(true)
    try {
      const { id } = await sdk.client.fetch<{ id: string }>(`/admin/imagera/products/${product.id}/photos`, {
        method: "POST", body: { photo, scene, size, shape, once: once.current.id },
      })
      once.current = undefined
      setMade((all) => [{ id, scene, status: "running", urls: [] }, ...all])
    } catch (error) {
      toast.error("The photo was not started", { description: words(error) })
    }
    setStarting(false)
  }

  const add = async (id: string) => {
    setAdding(id)
    try {
      await sdk.client.fetch(`/admin/imagera/products/${product.id}/images`, { method: "POST", body: { run: id } })
      localStorage.setItem(place, JSON.stringify(made.filter((one) => one.id !== id)))
      window.location.reload()
    } catch (error) {
      setAdding("")
      toast.error("The photo was not added", { description: words(error) })
    }
  }

  const price = dollars(offer?.usd ?? offer?.sizes.choices.find((choice) => choice.size === size)?.usd)

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">New photos with Imagera</Heading>
        <Text size="small" className="text-ui-fg-subtle">Your product in a new scene. The original photo stays as it is.</Text>
      </div>
      {problem && <Text size="small" className="text-ui-fg-error px-6 py-4">{problem}</Text>}
      {!photos.length && <Text size="small" className="text-ui-fg-subtle px-6 py-4">Add a photo of the product first.</Text>}
      {offer && photos.length > 0 && (
        <div className="flex flex-col gap-y-4 px-6 py-4">
          {offer.isTest && <Text size="small" className="text-ui-fg-subtle">You use a test key: nothing is charged, and every photo is the same sample.</Text>}
          {photos.length > 1 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Photo to start from">
              {photos.map((url, index) => (
                <button
                  key={url} type="button" aria-pressed={url === photo} aria-label={`Photo ${index + 1}`} onClick={() => setPhoto(url)}
                  className={clx("size-16 overflow-hidden rounded-md border-2", url === photo ? "border-ui-border-interactive" : "border-ui-border-base")}
                >
                  <img src={url} alt="" className="size-full object-cover" />
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-y-2">
            <Label size="small" weight="plus" htmlFor="imagera-scene">Scene</Label>
            <Textarea
              id="imagera-scene" rows={2} maxLength={2000} value={scene} onChange={(event) => setScene(event.target.value)}
              placeholder="On a wooden kitchen table, morning light from the left"
            />
          </div>
          <div className="flex gap-x-4">
            {offer.shapes.choices.length > 0 && (
              <Choice label="Shape" value={shape} onChange={setShape} rows={offer.shapes.choices.map((value) => ({ value, text: value === "auto" ? "Like the photo" : value }))} />
            )}
            {offer.sizes.choices.length > 0 && (
              <Choice label="Size" value={size} onChange={setSize} rows={offer.sizes.choices.map(({ size: value, usd }) => ({ value, text: `${value}  ${dollars(usd)}` }))} />
            )}
          </div>
          <Button size="small" className="self-end" onClick={make} isLoading={starting} disabled={!scene.trim() || Boolean(adding)}>
            Make a photo{price && `, ${price}`}
          </Button>
          {made.length > 0 && (
            <ul className="flex flex-wrap gap-4" aria-label="New photos">
              {made.map((one) => (
                <Card
                  key={one.id} made={one} isTest={offer.isTest} adding={adding === one.id}
                  onChange={(run) => setMade((all) => all.map((other) => (other.id === one.id ? { ...other, ...run } : other)))}
                  onAdd={() => add(one.id)}
                  onDiscard={() => setMade((all) => all.filter(({ id }) => id !== one.id))}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </Container>
  )
}

/** With the key everything starts fresh when somebody goes from one product to another. */
const ProductPhotos = ({ data }: DetailWidgetProps<AdminProduct>) => <NewPhotos key={data.id} product={data} />

export const config = defineWidgetConfig({ zone: "product.details", id: "medusa-plugin-imagera:product-photos" })

export default ProductPhotos
