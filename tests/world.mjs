// Stands in for the API in the tests, under its own name (see .github/workflows/test.yml): same paths, same answers, no cost.
// media.test takes the photos that are sent and holds the finished ones.
// A sign in the scene decides what happens: [fail] fails, [busy] has no free place at first, [lost] starts the run but its
// first answer never arrives.
import { readFileSync } from 'node:fs';
import { createServer as createPlainServer } from 'node:http';
import { createServer } from 'node:https';

const KEY = process.env.IMAGERA_API_KEY;
const MODELS = JSON.parse(readFileSync(new URL('./models.json', import.meta.url)));
const PNG = readFileSync(new URL('./new-photo.png', import.meta.url));

let calls = [];
let runs = [];
const uploads = {};

function check(schema, body) {
  const wrong = [];
  for (const name of schema.required) if (body[name] === undefined) wrong.push({ path: `/${name}`, message: 'is required' });
  for (const [name, value] of Object.entries(body)) {
    const rule = schema.properties[name];
    if (!rule) wrong.push({ path: `/${name}`, message: 'is not an input of this model' });
    else if (rule.enum ? !rule.enum.includes(value) : rule.type === 'array' ? !Array.isArray(value) : rule.type === 'integer' || rule.type === 'number' ? typeof value !== 'number' : typeof value !== rule.type) {
      wrong.push({ path: `/${name}`, message: 'does not fit' });
    }
  }
  return wrong;
}

function api(request, response, path, body) {
  const send = (status, data, headers = {}) => {
    response.writeHead(status, { 'content-type': status < 400 ? 'application/json' : 'application/problem+json', ...headers });
    response.end(JSON.stringify(data));
  };
  const problem = (status, code, detail, more = {}, headers = {}) => send(status, { title: code, status, detail, code, ...more }, headers);

  if (request.headers.authorization !== `Bearer ${KEY}`) return problem(401, 'unauthorized', 'The API key is missing or wrong.');
  if (path === '/v1/files') {
    const id = Object.keys(uploads).length + 1;
    uploads[id] = null;
    return send(201, { url: `https://media.test/upload/${id}`, upload_url: `https://media.test/upload/${id}?signature=abc`, method: 'PUT', headers: { 'content-type': body.content_type } });
  }
  const model = MODELS.find(({ id }) => path.endsWith(`/${id}`));
  if (request.method === 'GET' && model) return send(200, model);

  if (model) {
    const errors = check(model.input_schema, body);
    if (errors.length) return problem(422, 'invalid_request', 'The input does not fit the model.', { errors });
    const text = String(body.prompt ?? body.text);
    if (text.includes('[busy]') && calls.filter((call) => call.body?.prompt === body.prompt).length === 1) {
      return problem(429, 'concurrency_limit_reached', 'Too many runs at once.', {}, { 'retry-after': '1' });
    }
    const key = request.headers['idempotency-key'];
    const known = runs.find((run) => run.key === key);
    const wish = JSON.stringify(body);
    if (known) return known.wish === wish ? send(202, { request_id: known.id }, { 'idempotency-replayed': 'true' }) : problem(422, 'invalid_request', 'Same number, different request.');
    runs.push({ id: `req_${Date.now()}`, key, text, model, wish, looks: 0 });
    if (text.includes('[lost]')) return request.socket.destroy();
    return send(202, { request_id: runs.at(-1).id });
  }

  const [, id, isStatus] = /^\/v1\/queue\/requests\/([^/]+)(\/status)?$/.exec(path) ?? [];
  const run = runs.find((entry) => entry.id === id);
  if (!run) return problem(404, 'not_found', 'There is nothing here.');
  if (!isStatus) {
    const list = { image: 'images', video: 'videos', audio: 'audio' }[run.model.output_type];
    return send(200, { request_id: id, [list]: [{ url: `https://media.test/${id}.png?signature=abc` }] });
  }
  run.looks += 1;
  if (run.looks < 2) return send(200, { status: 'IN_PROGRESS' });
  if (run.text.includes('[fail]')) return send(200, { status: 'FAILED', error: { message: 'The model could not finish.' } });
  return send(200, { status: 'COMPLETED', cost: { usd: 0.056 } });
}

const server = createServer({ key: readFileSync('cert/key.pem'), cert: readFileSync('cert/cert.pem') }, async (request, response) => {
  const host = request.headers.host.split(':')[0];
  if (host === 'media.test' && request.method === 'GET') {
    response.writeHead(200, { 'content-type': 'image/png' });
    return response.end(PNG);
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  if (host === 'media.test') {
    uploads[/\d+/.exec(request.url)[0]] = { type: request.headers['content-type'], bytes: bytes.length };
    return response.end();
  }
  const body = bytes.length ? JSON.parse(bytes) : undefined;
  const path = request.url.split('?')[0];
  calls.push({ method: request.method, path, body, agent: request.headers['user-agent'] });
  return api(request, response, path, body);
});
server.listen(443);

/** For the test itself: what has been asked so far, and a clean start. */
createPlainServer((request, response) => {
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ calls, uploads, runs: runs.map(({ model, wish, ...run }) => run) }));
  if (request.method === 'DELETE') {
    calls = [];
    runs = [];
  }
}).listen(8080);
