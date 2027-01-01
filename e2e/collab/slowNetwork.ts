// A slow, stalled or refused connection to the account: a proxy in front of the test's client that delays what goes to `/api` (pages and
// scripts come at once). The page is opened at the proxy's own port, so its cookies are set there (`slowPerson`).

import http from 'node:http';
import net from 'node:net';
import type { Browser, Page } from '@playwright/test';
import { App, expect } from '../fixtures';
import { CLIENT_ORIGIN, CLIENT_PORT } from '../ports.ts';
import { uniqueEmail, type Person } from './helpers';

/** Milliseconds, or never answered. */
export type Delay = number | 'stall';

export class SlowNetwork {
  /** Every request, and every room. */
  http: Delay = 0;
  ws: Delay = 0;
  /** Downloads of documents' files, on top of that. */
  file: Delay = 0;
  /** How long what a document's save sends takes to get out (a slow uplink), ms. */
  upload = 0;
  /** The list of the account's documents, on top of that. */
  list: Delay = 0;
  /** What a room says once its document has been fetched from it (the edits made since that copy first), on top of `ws`. */
  after: Delay = 0;
  /** Everything said in a room, each way. */
  line = 0;
  /** How many connections to rooms were made, and how much was said in them, each way. */
  rooms = { opened: 0, sent: 0, received: 0 };
  /** What was asked for since it was last emptied: `GET /api/documents/<id>`. */
  asked: string[] = [];
  /** What is held until `release` (`PUT /api/documents/<id>?base=…`): for what has to come in a certain order. */
  hold: ((request: string) => boolean) | null = null;
  private held = new Set<() => void>();
  private lines = new Set<net.Socket>();

  private constructor(private readonly server: http.Server) {}

  static start(): Promise<SlowNetwork> {
    const headers = (h: http.IncomingHttpHeaders) => ({ ...h, host: `localhost:${CLIENT_PORT}`, ...(h.origin && { origin: CLIENT_ORIGIN }) });
    const server = http.createServer(async (req, res) => {
      if (req.url!.startsWith('/api')) {
        slow.asked.push(`${req.method} ${req.url}`);
        if (slow.hold?.(`${req.method} ${req.url}`)) await slow.wait(() => 'stall');
        await slow.wait(() => slow.http);
        if (req.method === 'GET' && req.url === '/api/documents') await slow.wait(() => slow.list);
        if (req.method === 'GET' && /^\/api\/documents\/[0-9a-f-]{36}$/.test(req.url!)) await slow.wait(() => slow.file);
      }
      const up = http.request({ host: 'localhost', port: CLIENT_PORT, method: req.method, path: req.url, headers: headers(req.headers) }, (r) => {
        res.writeHead(r.statusCode!, r.headers);
        r.pipe(res);
      });
      up.on('error', () => res.destroy());
      if (!slow.upload || req.method !== 'PUT' || !/^\/api\/documents\/[0-9a-f-]{36}(\?|$)/.test(req.url!)) return void req.pipe(up);
      // Bit by bit, as over a slow line: the account hears of it at once, and has it all only then.
      const body = Buffer.concat(await req.toArray());
      const steps = 20;
      for (let i = 0; i < steps && !up.destroyed; i++) {
        up.write(body.subarray(Math.floor((body.length * i) / steps), Math.floor((body.length * (i + 1)) / steps)));
        await new Promise((resolve) => setTimeout(resolve, slow.upload / steps));
      }
      up.end();
    });
    const slow = new SlowNetwork(server);
    server.on('upgrade', async (req, socket, head) => {
      socket.on('error', () => socket.destroy());
      // (Not Vite's own, which has the page reload once it is back.)
      if (req.url!.startsWith('/api')) slow.lines.add(socket as net.Socket);
      socket.on('close', () => slow.lines.delete(socket as net.Socket));
      if (req.url!.startsWith('/api')) await slow.wait(() => slow.ws);
      const up = net.connect(CLIENT_PORT, 'localhost', () => {
        const lines = Object.entries(headers(req.headers)).map(([k, v]) => `${k}: ${String(v)}`);
        up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
        if (head.length) up.write(head);
        const room = req.url!.startsWith('/api/rooms/');
        if (room) slow.rooms.opened++;
        const later = (go: () => void) => (room && slow.line ? setTimeout(go, slow.line) : go());
        // In turn, however long each waits.
        let turn = Promise.resolve();
        const from = slow.asked.length;
        up.on('data', (data) => {
          const late = !!slow.after && slow.asked.slice(from).some((r) => /^GET \/api\/rooms\/.*\/document/.test(r));
          turn = turn.then(() => (late ? slow.wait(() => slow.after) : undefined)).then(() => void later(() => socket.write(data)));
          if (room) slow.rooms.received++;
        });
        up.on('end', () => void turn.then(() => later(() => socket.end())));
        socket.on('data', (data) => {
          if (room) slow.rooms.sent++;
          later(() => up.write(data));
        });
        socket.on('end', () => later(() => up.end()));
      });
      up.on('error', () => socket.destroy());
      socket.on('close', () => up.destroy());
    });
    return new Promise((resolve) => server.listen(0, () => resolve(slow)));
  }

  get port(): number {
    return (this.server.address() as net.AddressInfo).port;
  }

  /** The connection is fast again: what was held goes on. */
  fast(): void {
    this.http = this.ws = this.file = this.list = this.after = this.line = this.upload = 0;
    this.hold = null;
    this.release();
  }

  /** What was held goes on (how many it was); what is asked for from now on is as slow as set. */
  release(): number {
    const { size } = this.held;
    for (const go of this.held) go();
    this.held.clear();
    return size;
  }

  /** The connections to rooms are lost, as they are when the network is (a context set offline keeps those it has). */
  cut(): void {
    for (const line of this.lines) line.destroy();
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  private wait(delay: () => Delay): Promise<void> {
    const ms = delay();
    if (!ms) return Promise.resolve();
    return new Promise((resolve) => {
      this.held.add(resolve);
      if (ms !== 'stall') setTimeout(resolve, ms);
    });
  }
}

/** A person (of a new account, or `email`'s) whose connection is `slow`. */
export async function slowPerson(browser: Browser, slow: SlowNetwork, email = uniqueEmail('slow')): Promise<Person> {
  const context = await browser.newContext({ baseURL: `http://localhost:${slow.port}`, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.request.get(`/api/auth/start/dev?as=${encodeURIComponent(email)}`, { maxRedirects: 0 });
  const page = await context.newPage();
  return { context, page, email, app: new App(page), name: email.split('@')[0]! };
}

export const fileRow = (page: Page, name: string) => page.locator('.wm-files-tree').getByText(name, { exact: true }).first();

/** Opens a document from the Files sidebar and answers how long its loading screen stayed, ms: fails after `most`. */
export async function openTimed(page: Page, name: string, most: number): Promise<number> {
  await fileRow(page, name).click();
  const from = Date.now();
  const title = name.replace(/\.\w+$/, '');
  await expect
    .poll(() => page.evaluate((title) => document.title.includes(title) && [...document.querySelectorAll('.wm-loading')].every((e) => (e as HTMLElement).hidden) && (window as unknown as { golem: { state(): { loaded: boolean } } }).golem.state().loaded, title), { timeout: most, intervals: [25] })
    .toBe(true);
  return Date.now() - from;
}
