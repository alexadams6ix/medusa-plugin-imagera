import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types"
import Medusa from "@medusajs/js-sdk"
import { Button, Container, Heading, Label, Select, Text, Textarea, clx, toast } from "@medusajs/ui"
import { useEffect, useRef, useState } from "react"

const sdk = new Medusa({ baseUrl: __BACKEND_URL__ || "/", auth: { type: "session" } })

type Offer = {
  name: string
  shapes: { choices: string[]; preset?: string }
  sizes: { choices: { size: string; usd?: number }[]; preset?: string }
}
type Run = { status: "running" | "done" | "failed"; urls: string[]; usd?: number; reason?: string }

const dollars = (usd?: number) => (usd ? `$${usd < 0.1 ? usd.toFixed(3) : usd.toFixed(2)}` : "")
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

const ProductPhotos = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const photos = [...new Set([product.thumbnail, ...(product.images ?? []).map(({ url }) => url)])].filter((url): url is string => Boolean(url))
  const [offer, setOffer] = useState<Offer>()
  const [problem, setProblem] = useState("")
  const [photo, setPhoto] = useState(photos[0])
  const [scene, setScene] = useState("")
  const [shape, setShape] = useState<string>()
  const [size, setSize] = useState<string>()
  const [run, setRun] = useState<Run & { id: string }>()
  const [adding, setAdding] = useState(false)
  // When the answer to a press gets lost and the button is pressed again, the same number makes sure that it is paid once.
  const once = useRef<{ wish: string; id: string } | undefined>(undefined)
  const running = run?.status === "running"

  useEffect(() => {
    sdk.client.fetch<{ offer: Offer }>("/admin/imagera").then(({ offer }) => {
      setOffer(offer)
      setShape(offer.shapes.preset)
      setSize(offer.sizes.preset)
    }, (error) => setProblem(words(error)))
  }, [])

  useEffect(() => {
    if (!run || run.status !== "running") return
    const timer = setTimeout(() => {
      sdk.client.fetch<{ run: Run }>(`/admin/imagera/runs/${encodeURIComponent(run.id)}`).then(
        ({ run: next }) => {
          setRun({ ...next, id: run.id })
          if (next.status === "failed") toast.error("No photo this time", { description: `${next.reason} Nothing was charged.` })
        },
        // One lost answer is no reason to give up on a photo that is being made.
        () => setRun({ ...run }),
      )
    }, 2500)
    return () => clearTimeout(timer)
  }, [run])

  const make = async () => {
    const wish = JSON.stringify([photo, scene, size, shape])
    if (once.current?.wish !== wish) once.current = { wish, id: crypto.randomUUID() }
    setRun({ id: "", status: "running", urls: [] })
    try {
      const { id } = await sdk.client.fetch<{ id: string }>(`/admin/imagera/products/${product.id}/photos`, {
        method: "POST", body: { photo, scene, size, shape, once: once.current.id },
      })
      once.current = undefined
      setRun({ id, status: "running", urls: [] })
    } catch (error) {
      setRun(undefined)
      toast.error("The photo was not started", { description: words(error) })
    }
  }

  const add = async () => {
    setAdding(true)
    try {
      await sdk.client.fetch(`/admin/imagera/products/${product.id}/images`, { method: "POST", body: { run: run?.id } })
      window.location.reload()
    } catch (error) {
      setAdding(false)
      toast.error("The photo was not added", { description: words(error) })
    }
  }

  const price = dollars(offer?.sizes.choices.find((choice) => choice.size === size)?.usd)

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">New photos with Imagera</Heading>
        <Text size="small" className="text-ui-fg-subtle">Your product in a new scene. The original photo stays as it is.</Text>
      </div>
      {problem && <Text size="small" className="px-6 py-4 text-ui-fg-error">{problem}</Text>}
      {!photos.length && <Text size="small" className="px-6 py-4 text-ui-fg-subtle">Add a photo of the product first.</Text>}
      {offer && photos.length > 0 && (
        <div className="flex flex-col gap-y-4 px-6 py-4">
          {photos.length > 1 && (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Photo to start from">
              {photos.map((url, index) => (
                <button
                  key={url} type="button" role="radio" aria-checked={url === photo} aria-label={`Photo ${index + 1}`} onClick={() => setPhoto(url)}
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
          {run?.status === "done" && (
            <div className="flex flex-wrap gap-4">
              {run.urls.map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer">
                  <img src={url} alt={`New photo: ${scene}`} className="max-h-96 rounded-lg" />
                </a>
              ))}
            </div>
          )}
          <div className="flex items-center justify-end gap-x-2">
            {running && <Text size="small" className="mr-auto text-ui-fg-subtle">Making the photo. This can take a minute.</Text>}
            {run?.status === "done" && <Text size="small" className="mr-auto text-ui-fg-subtle">Finished{run.usd ? `, ${dollars(run.usd)} charged` : ""}.</Text>}
            {run?.status === "done" && <Button size="small" onClick={add} isLoading={adding}>Add to product</Button>}
            <Button size="small" variant={run?.status === "done" ? "secondary" : "primary"} onClick={make} isLoading={running} disabled={!scene.trim() || adding}>
              {run?.status === "done" ? "Make another" : "Make a photo"}{price && `, ${price}`}
            </Button>
          </div>
        </div>
      )}
    </Container>
  )
}

export const config = defineWidgetConfig({ zone: "product.details", id: "medusa-plugin-imagera:product-photos" })

export default ProductPhotos
