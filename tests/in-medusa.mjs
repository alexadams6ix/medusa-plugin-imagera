// Uses the plugin in a real Medusa shop: first by its routes, then with the mouse on the page of a product.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const SHOP = 'http://localhost:9000';
const [email, password] = ['admin@example.com', 'only-for-this-test'];
const PHOTO = readFileSync(new URL('./product-photo.jpg', import.meta.url));

const { token } = await (await fetch(`${SHOP}/auth/user/emailpass`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
})).json();
async function shop(path, body) {
  const isForm = body instanceof FormData;
  const response = await fetch(`${SHOP}/admin${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token}`, ...(!isForm && { 'content-type': 'application/json' }) },
    body: isForm ? body : body && JSON.stringify(body),
  });
  return { status: response.status, ...await response.json() };
}
const world = async () => (await fetch('http://localhost:8080')).json();
const starts = async () => (await world()).calls.filter(({ path }) => path.startsWith('/v1/queue/seedream'));

async function makeProduct(title) {
  const form = new FormData();
  form.append('files', new Blob([PHOTO], { type: 'image/jpeg' }), 'cup.jpg');
  const { files: [{ url }] } = await shop('/uploads', form);
  const answer = await shop('/products', { title, options: [{ title: 'Size', values: ['One'] }], images: [{ url }], thumbnail: url });
  assert.ok(answer.product, JSON.stringify(answer));
  return answer.product;
}
async function finish(id) {
  for (let look = 0; look < 20; look++) {
    const { run } = await shop(`/imagera/runs/${id}`);
    if (run.status !== 'running') return run;
    await new Promise((done) => setTimeout(done, 300));
  }
  throw new Error('The run did not end');
}

const cup = await makeProduct('Blue cup');
const ask = (more) => shop(`/imagera/products/${cup.id}/photos`, { photo: cup.thumbnail, scene: 'On a wooden table', size: '2K', shape: '1:1', once: crypto.randomUUID(), ...more });

const tests = {
  async 'the form gets shapes, sizes and the price of each size'() {
    const { offer } = await shop('/imagera');
    assert.equal(offer.name, 'Seedream 5.5 Edit');
    assert.equal(offer.sizes.preset, '1K');
    assert.deepEqual(offer.sizes.choices.map(({ size }) => size), ['1K', '1.5K', '2K', '3K']);
    assert.ok(offer.sizes.choices.every(({ usd }) => usd > 0));
    assert.ok(offer.shapes.choices.includes('auto'));
  },
  async 'a new photo is made from the photo of the product and lands in its pictures'() {
    const { id } = await ask();
    const [{ body }] = await starts();
    assert.match(body.prompt, /exactly the product.*On a wooden table$/);
    assert.equal(body.size, '2K');
    assert.equal(body.aspect_ratio, '1:1');
    assert.match(body.image_urls[0], /^https:\/\/media\.test\/upload\/1$/);
    assert.deepEqual((await world()).uploads[1], { type: 'image/jpeg', bytes: PHOTO.length });
    const run = await finish(id);
    assert.equal(run.status, 'done');
    assert.equal(run.usd, 0.056);
    const { images: [added] } = await shop(`/imagera/products/${cup.id}/images`, { run: id });
    const { product } = await shop(`/products/${cup.id}`);
    assert.deepEqual(product.images.map(({ url }) => url), [cup.thumbnail, added]);
    assert.equal(product.images[0].id, cup.images[0].id, 'the first photo is still the same entry');
    assert.equal(product.thumbnail, cup.thumbnail);
    const file = await fetch(added);
    assert.equal(file.status, 200);
    assert.ok(added.startsWith(SHOP), 'the file belongs to the shop');
  },
  async 'pressed twice with a lost answer, paid once'() {
    const before = (await world()).runs.length;
    const once = crypto.randomUUID();
    const first = await ask({ scene: 'In the snow [lost]', once });
    const second = await ask({ scene: 'In the snow [lost]', once });
    assert.equal(first.id, second.id);
    assert.equal((await world()).runs.length, before + 1);
  },
  async 'a busy API is asked again'() {
    assert.ok((await ask({ scene: 'At the sea [busy]' })).id);
  },
  async 'a failed run says why'() {
    const run = await finish((await ask({ scene: 'On the moon [fail]' })).id);
    assert.deepEqual([run.status, run.reason], ['failed', 'The model could not finish.']);
  },
  async 'only photos of this product are opened'() {
    const { status, message } = await ask({ photo: 'http://169.254.169.254/latest' });
    assert.equal(status, 400);
    assert.match(message, /photos of this product/);
  },
  async 'without a scene nothing starts'() {
    assert.equal((await ask({ scene: '  ' })).status, 400);
  },
  async 'a wrong size is explained'() {
    const { status, message } = await ask({ size: '9K' });
    assert.equal(status, 400);
    assert.match(message, /size/);
  },
  async 'signed-out people get nothing'() {
    assert.equal((await fetch(`${SHOP}/admin/imagera`)).status, 401);
  },
};

let wrong = 0;
const check = async (name, test) => {
  try {
    await test();
    console.log(`ok     ${name}`);
  } catch (error) {
    wrong += 1;
    console.log(`WRONG  ${name}\n       ${error.message.replaceAll('\n', '\n       ')}`);
  }
};
for (const [name, test] of Object.entries(tests)) await check(name, test);

mkdirSync('look', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1500 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await check('the shop owner makes a photo and adds it', async () => {
  const bowl = await makeProduct('Kobo tea bowl');
  await page.goto(`${SHOP}/app/login`, { timeout: 90_000 });
  await page.locator('input[name=email]').fill(email, { timeout: 90_000 });
  await page.locator('input[name=password]').fill(password);
  await page.getByRole('button', { name: /continue|sign in|log ?in/i }).first().click();
  await page.waitForURL((url) => !url.pathname.includes('login'), { timeout: 60_000 });
  await page.goto(`${SHOP}/app/products/${bowl.id}`);
  const part = page.locator('div').filter({ has: page.getByRole('heading', { name: 'New photos with Imagera' }) }).last().locator('..');
  await part.waitFor({ timeout: 60_000 });
  const button = page.getByRole('button', { name: /^Make a photo, \$0\.\d+$/ });
  await button.waitFor();
  assert.ok(await button.isDisabled(), 'nothing to press before there is a scene');
  await page.getByLabel('Scene').fill('On a wooden kitchen table, morning light from the left');
  await part.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await part.screenshot({ path: 'look/form.png' });
  await page.screenshot({ path: 'look/page.png' });
  await button.click();
  await page.getByText('Making the photo').waitFor();
  await page.getByRole('button', { name: 'Add to product' }).waitFor({ timeout: 20_000 });
  const made = page.getByAltText(/^New photo: /);
  await made.scrollIntoViewIfNeeded();
  assert.ok(await made.evaluate((image) => image.decode().then(() => image.naturalWidth > 0)), 'the finished photo is shown');
  await part.screenshot({ path: 'look/done.png' });
  await page.screenshot({ path: 'look/finished.png' });
  await page.getByRole('button', { name: 'Add to product' }).click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: 'look/added.png' });
  const { product } = await shop(`/products/${bowl.id}`);
  assert.equal(product.images.length, 2);
  assert.deepEqual(errors, []);
});
if (wrong) await page.screenshot({ path: 'look/last.png', timeout: 5000 }).catch(() => {});
await browser.close();
process.exit(wrong ? 1 : 0);
