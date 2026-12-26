# Imagera for Medusa

New photos for the products of your shop. On the page of a product in the Medusa admin you pick one of its photos, describe a scene and get your product in that scene. One press adds the result to the product.

![Left a plain photo of a green matcha tin, right the same tin on a stone plinth with palm shadows, every word on the label the same](https://raw.githubusercontent.com/alexadams6ix/medusa-plugin-imagera/main/pictures/before-after.jpg)

Left the photo in the shop, right what the plugin's model and words made of it. The scene was: "standing on a travertine stone plinth with soft palm-leaf shadows across it, warm morning light, minimal luxury still life". The tin is a sample of ours, not a product you can buy.

![The block on the page of a product: scene, shape, size and a button with the price](https://raw.githubusercontent.com/alexadams6ix/medusa-plugin-imagera/main/pictures/form.jpg)

- The price stands on the button before you press it, and the charge stands below the finished photo.
- Your original photos stay as they are. You decide which new photo goes into the shop.
- The file is copied into your own storage, whichever file provider you use.
- You can try it for free with a test key: every photo is then the same sample, and nothing is charged.

## Install

```bash
npm install medusa-plugin-imagera
```

Add it to `medusa-config.ts`:

```ts
module.exports = defineConfig({
  // …
  plugins: [
    {
      resolve: "medusa-plugin-imagera",
      options: { apiKey: process.env.IMAGERA_API_KEY },
    },
  ],
})
```

You make the key at [platform.imagera.ai/keys](https://platform.imagera.ai/keys) and put it into `.env` as `IMAGERA_API_KEY`. Take the type "Test" to try the plugin and a live key for real photos. The API runs on a prepaid balance; a run that fails costs nothing.

Then start your shop again and open a product. Medusa puts new blocks at the end of the page. To move "New photos with Imagera" up to the product's media, press the adjustments icon next to the bell, choose "Customize page" and drag the block. You can do that for yourself or for the whole team.

## Write a good scene

Say where the product stands, what is around it and where the light comes from:

- `On a wooden kitchen table, morning light from the left, a linen napkin next to it`
- `In the snow in front of a mountain hut, blue hour`
- `Held in two hands, soft daylight, blurred café in the background`

You do not need to describe the product. The plugin sends its photo along and asks the model to keep shape, colours, labels and text. Look at the result before you add it: a model can still change a small detail, and buyers should see what they get.

## Options

| Option | Meaning |
|---|---|
| `apiKey` | Your key. Needed. |
| `model` | The model that changes the photo. Without it the plugin uses `seedream-5-5-edit`. Other [models](https://platform.imagera.ai/models) that take a prompt and one picture in `image_urls` work too, for example `nano-banana-3-edit` or `gpt-image-2-edit`. |
| `backupServers` | With `true`, a second server finishes the photo when the first one fails, and that can cost more than the price on the button. Without it such a run fails and costs nothing. |

## What happens with the data

The photo you pick and your scene go to the Imagera API, from your server and not from the browser, so the key never leaves the server. Only people who are signed in to your admin can use the block. The plugin adds no tables to your database.

## Routes

The block uses four routes, which you can also call yourself as a signed-in admin:

| Route | What it does |
|---|---|
| `GET /admin/imagera` | shapes, sizes and prices |
| `POST /admin/imagera/products/:id/photos` | starts a photo: `photo`, `scene`, `size`, `shape`, and `once`, a number of your choice so that a repeated request is paid once |
| `GET /admin/imagera/runs/:run` | how far it is, and the finished photo |
| `POST /admin/imagera/products/:id/images` | adds the photo of a finished `run` to the product |

It works with Medusa 2.18 and newer. Every change is tested in two real shops, Medusa 2.18 and 2.25, by these routes and with the mouse, against a stand-in for the API.

---

Made by the team of [Imagera](https://imagera.ai/), an AI studio for pictures, video, voice and music in the browser. The API has its own site: [platform.imagera.ai](https://platform.imagera.ai/). Questions and ideas are welcome as an [issue](https://github.com/alexadams6ix/medusa-plugin-imagera/issues). The code was written with AI assistance (Claude Code). MIT licence.
