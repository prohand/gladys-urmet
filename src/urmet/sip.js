// -----------------------------------------------------------------------------
// Minimal SIP-over-TLS client for the Urmet CallMe service.
//
// One persistent TLS connection carries the REGISTER, the out-of-dialog
// MESSAGEs of the commands (JSON bodies, replies correlated by their `id`) and
// the inbound requests: the INVITE of an entrance panel is a doorbell ring.
// The integration never answers a call (no media): it rings (180) and lets
// the panel cancel, so the CallMe app of the household is undisturbed.
// -----------------------------------------------------------------------------

import { createHash, randomUUID } from 'node:crypto';
import tls from 'node:tls';
import { createLogger } from '@gladysassistant/integration-sdk';
import { randomToken } from './protocol.js';

const logger = createLogger({ name: 'urmet-sip' });

export const SIP_PORT = 5061;
const USER_AGENT = 'UrmetCallForwarding-Android';
const REQUEST_TIMEOUT_MS = 12_000;

const md5 = (value) => createHash('md5').update(value).digest('hex');

const defaultSocketFactory = (host, port, onConnect) =>
  tls.connect({ host, port, servername: host }, onConnect);

/** Parse the head of a SIP message: start line + lowercased headers. */
export function parseSipHead(head) {
  const lines = head.split('\r\n');
  const headers = { _start: lines[0] ?? '', _raw: head };
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }
  }
  return headers;
}

/** Parse the parameters of a WWW-Authenticate / Proxy-Authenticate header. */
export function parseChallenge(value) {
  const params = {};
  const pattern = /(\w+)=("([^"]*)"|[^,\s]+)/g;
  let match;
  while ((match = pattern.exec(value ?? ''))) {
    params[match[1]] = match[3] ?? match[2];
  }
  return params;
}

/** Digest Authorization value (RFC 2617, MD5, with or without qop=auth). */
export function digestAuthorization({ username, password, method, uri, challenge, cnonce }) {
  const realm = challenge.realm ?? '';
  const ha1 = md5(`${username}:${realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  const qop = challenge.qop ? 'auth' : undefined;
  const nc = '00000001';
  const response = qop
    ? md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : md5(`${ha1}:${challenge.nonce}:${ha2}`);
  const parts = [
    `username="${username}"`,
    `realm="${realm}"`,
    `nonce="${challenge.nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
    'algorithm=MD5',
  ];
  if (qop) {
    parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  }
  if (challenge.opaque) {
    parts.push(`opaque="${challenge.opaque}"`);
  }
  return `Digest ${parts.join(', ')}`;
}

export class SipClient {
  /**
   * @param {{ host: string, port?: number, username: string, password: string,
   *   realm: string, socketFactory?: Function }} options
   */
  constructor({ host, port = SIP_PORT, username, password, realm, socketFactory }) {
    this.host = host;
    this.port = port;
    this.username = username;
    this.password = password;
    this.realm = realm;
    this.socketFactory = socketFactory ?? defaultSocketFactory;
    this.socket = undefined;
    this.buffer = Buffer.alloc(0);
    this.localAddress = '0.0.0.0';
    this.localPort = 0;
    // Our public address as the registrar sees it (received/rport): the
    // Contact must advertise it, not the private address of the container.
    this.publicAddress = '';
    this.publicPort = 0;
    this.callId = randomToken(16);
    this.fromTag = randomToken(12);
    this.cseq = 1;
    // A stable instance id: a re-REGISTER replaces our binding, never adds one.
    this.instanceId = randomUUID();
    this.grantedExpires = 0;
    this.registeredAt = 0;
    this.pendingResponses = new Map();
    this.pendingReplies = new Map();
    this.ringing = new Map();
    this.closing = false;
    /** @type {((info: { headers: Record<string, string>, callId: string }) => void) | undefined} */
    this.onInvite = undefined;
  }

  get uri() {
    return `sip:${this.username}@${this.realm}`;
  }

  connect() {
    this.closing = false;
    this.buffer = Buffer.alloc(0);
    return new Promise((resolve, reject) => {
      let settled = false;
      const socket = this.socketFactory(this.host, this.port, () => {
        this.localAddress = socket.localAddress || '0.0.0.0';
        this.localPort = socket.localPort || 0;
        settled = true;
        resolve();
      });
      this.socket = socket;
      socket.on('data', (chunk) => {
        this.buffer = Buffer.concat([this.buffer, Buffer.from(chunk)]);
        this.drain();
      });
      socket.on('error', (err) => {
        if (!settled) {
          settled = true;
          reject(err);
          return;
        }
        logger.warn(`SIP connection error: ${err.message}`);
      });
      socket.on('close', () => {
        if (!this.closing) {
          logger.warn(`SIP connection of ${this.username} closed`);
        }
      });
    });
  }

  /** True while the TLS connection is open. */
  alive() {
    return Boolean(this.socket) && !this.socket.destroyed;
  }

  /** CRLF keepalive (RFC 5626): keeps the NAT mapping and the registrar link warm. */
  keepalive() {
    if (this.alive()) {
      this.socket.write('\r\n\r\n');
    }
  }

  close() {
    this.closing = true;
    for (const resolve of this.pendingResponses.values()) {
      resolve(null);
    }
    for (const resolve of this.pendingReplies.values()) {
      resolve(null);
    }
    this.socket?.destroy();
  }

  /** True once half of the expiry granted by the registrar has elapsed. */
  dueForRegister(now = Date.now()) {
    if (!this.registeredAt) {
      return true;
    }
    return now - this.registeredAt >= Math.max(60, this.grantedExpires / 2) * 1000;
  }

  contact() {
    const address = this.publicAddress || this.localAddress;
    const port = this.publicPort || this.localPort;
    return `<sip:${this.username}@${address}:${port};transport=tls>`;
  }

  build(method, requestUri, toUri, callId, extraHeaders, body, authorization) {
    const branch = `z9hG4bK${randomToken(16)}`;
    const lines = [
      `${method} ${requestUri} SIP/2.0`,
      `Via: SIP/2.0/TLS ${this.localAddress}:${this.localPort};branch=${branch};rport`,
      'Max-Forwards: 70',
      `From: <${this.uri}>;tag=${this.fromTag}`,
      `To: <${toUri}>`,
      `Call-ID: ${callId}`,
      `CSeq: ${this.cseq++} ${method}`,
    ];
    if (authorization) {
      lines.push(`${authorization.header}: ${authorization.value}`);
    }
    lines.push(
      ...extraHeaders,
      `User-Agent: ${USER_AGENT}`,
      `Content-Length: ${Buffer.byteLength(body)}`,
    );
    return { message: `${lines.join('\r\n')}\r\n\r\n${body}`, branch };
  }

  send(message, branch, timeoutMs) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingResponses.delete(branch);
        resolve(null);
      }, timeoutMs);
      this.pendingResponses.set(branch, (response) => {
        clearTimeout(timer);
        this.pendingResponses.delete(branch);
        resolve(response);
      });
      if (!this.alive()) {
        this.pendingResponses.get(branch)(null);
        return;
      }
      this.socket.write(message);
    });
  }

  /** Send a request, answering one digest challenge. Resolves the final response or null. */
  async request(method, requestUri, toUri, extraHeaders, body = '', callId = randomToken(16)) {
    const first = this.build(method, requestUri, toUri, callId, extraHeaders, body);
    let response = await this.send(first.message, first.branch, REQUEST_TIMEOUT_MS);
    if (response && (response.status === 401 || response.status === 407)) {
      const challenge = parseChallenge(
        response.headers['www-authenticate'] ?? response.headers['proxy-authenticate'],
      );
      const value = digestAuthorization({
        username: this.username,
        password: this.password,
        method,
        uri: requestUri,
        challenge: { realm: this.realm, ...challenge },
        cnonce: randomToken(16),
      });
      const header = response.status === 407 ? 'Proxy-Authorization' : 'Authorization';
      const second = this.build(method, requestUri, toUri, callId, extraHeaders, body, {
        header,
        value,
      });
      response = await this.send(second.message, second.branch, REQUEST_TIMEOUT_MS);
    }
    return response;
  }

  /** REGISTER the account. Resolves the SIP status (0 without an answer). */
  async register(expires = 3600) {
    const response = await this.request(
      'REGISTER',
      `sip:${this.realm};transport=tls`,
      this.uri,
      [
        `Contact: ${this.contact()};+sip.instance="<urn:uuid:${this.instanceId}>";reg-id=1`,
        `Expires: ${expires}`,
        'Supported: outbound, path, gruu',
      ],
      '',
      this.callId,
    );
    if (response?.status === 200) {
      const ours = response.headers._raw
        .split('\r\n')
        .find((line) => /^(contact|m):/i.test(line) && line.includes(this.instanceId));
      const granted = (ours && /;\s*expires=(\d+)/i.exec(ours)?.[1]) || response.headers.expires;
      this.grantedExpires = /^\d+$/.test(String(granted ?? '')) ? Number(granted) : expires;
      this.registeredAt = Date.now();
    }
    return response?.status ?? 0;
  }

  /**
   * Send a CallMe command (JSON body) and, by default, await its reply: a
   * separate inbound MESSAGE carrying the same `id`.
   * @returns {Promise<{ status: number, reply: object | null }>}
   */
  async sendCommand(toUri, body, { waitReply = true, timeoutMs = 15_000 } = {}) {
    let timer;
    const replyPromise = waitReply
      ? new Promise((resolve) => {
          this.pendingReplies.set(body.id, resolve);
          timer = setTimeout(() => resolve(null), timeoutMs);
        })
      : Promise.resolve(null);
    try {
      const response = await this.request(
        'MESSAGE',
        toUri,
        toUri,
        [`Contact: ${this.contact()}`, 'Content-Type: text/plain'],
        JSON.stringify(body),
      );
      const status = response?.status ?? 0;
      const delivered = status >= 200 && status < 300;
      const reply = delivered ? await replyPromise : null;
      return { status, reply };
    } finally {
      clearTimeout(timer);
      this.pendingReplies.delete(body.id);
    }
  }

  // --- Inbound stream ---------------------------------------------------------

  drain() {
    for (;;) {
      // Keepalive CRLFs between messages.
      while (this.buffer.length >= 2 && this.buffer[0] === 0x0d && this.buffer[1] === 0x0a) {
        this.buffer = this.buffer.subarray(2);
      }
      const end = this.buffer.indexOf('\r\n\r\n');
      if (end < 0) {
        return;
      }
      const headers = parseSipHead(this.buffer.subarray(0, end).toString('utf8'));
      const length = Number.parseInt(headers['content-length'] ?? headers.l ?? '0', 10) || 0;
      if (this.buffer.length < end + 4 + length) {
        return;
      }
      const body = this.buffer.subarray(end + 4, end + 4 + length).toString('utf8');
      this.buffer = this.buffer.subarray(end + 4 + length);
      try {
        this.dispatch(headers, body);
      } catch (err) {
        logger.warn(`Inbound SIP message ignored: ${err.message}`);
      }
    }
  }

  dispatch(headers, body) {
    const start = headers._start;
    if (start.startsWith('SIP/2.0')) {
      this.onResponse(Number.parseInt(start.split(' ')[1], 10), headers, body);
      return;
    }
    const method = start.split(' ')[0];
    const callId = headers['call-id'] ?? headers.i ?? '';
    if (method === 'MESSAGE') {
      this.respond(headers, 200, 'OK');
      this.onMessage(body);
    } else if (method === 'OPTIONS') {
      this.respond(headers, 200, 'OK');
    } else if (method === 'INVITE') {
      // Ring, never answer: the household phones keep the call.
      this.respond(headers, 100, 'Trying');
      const toTag = randomToken(10);
      this.respond(headers, 180, 'Ringing', toTag);
      if (!this.ringing.has(callId)) {
        this.ringing.set(callId, { headers, toTag });
        // A panel always cancels its call; forget it anyway after two minutes.
        setTimeout(() => this.ringing.delete(callId), 120_000).unref?.();
        this.onInvite?.({ headers, callId });
      }
    } else if (method === 'CANCEL') {
      this.respond(headers, 200, 'OK');
      const call = this.ringing.get(callId);
      if (call) {
        this.respond(call.headers, 487, 'Request Terminated', call.toTag);
        this.ringing.delete(callId);
      }
    } else if (method === 'BYE') {
      this.respond(headers, 200, 'OK');
      this.ringing.delete(callId);
    } else if (method === 'ACK') {
      this.ringing.delete(callId);
    }
  }

  onResponse(status, headers) {
    // Learn our public mapping from the registrar's annotations on our Via.
    const via = headers.via ?? headers.v ?? '';
    const received = /received=([^;,\s]+)/.exec(via)?.[1];
    const rport = /rport=(\d+)/.exec(via)?.[1];
    if (received) {
      this.publicAddress = received;
    }
    if (rport) {
      this.publicPort = Number(rport);
    }
    if (status < 200) {
      return;
    }
    const branch = /branch=([^;,\s]+)/.exec(via)?.[1];
    const resolve = branch ? this.pendingResponses.get(branch) : undefined;
    resolve?.({ status, headers });
  }

  onMessage(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return;
    }
    const resolve = this.pendingReplies.get(parsed?.id);
    resolve?.(parsed);
  }

  respond(request, code, reason, toTag) {
    const routing = request._raw
      .split('\r\n')
      .slice(1)
      .filter((line) => /^(via|v|record-route)\s*:/i.test(line));
    let to = request.to ?? request.t ?? '';
    if (toTag && !/;\s*tag=/i.test(to)) {
      to += `;tag=${toTag}`;
    }
    const lines = [
      `SIP/2.0 ${code} ${reason}`,
      ...routing,
      `From: ${request.from ?? request.f ?? ''}`,
      `To: ${to}`,
      `Call-ID: ${request['call-id'] ?? request.i ?? ''}`,
      `CSeq: ${request.cseq ?? ''}`,
      'Content-Length: 0',
    ];
    if (this.alive()) {
      this.socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    }
  }
}
