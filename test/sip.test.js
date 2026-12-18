import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { SipClient, digestAuthorization, parseChallenge, parseSipHead } from '../src/urmet/sip.js';

const md5 = (value) => createHash('md5').update(value).digest('hex');

/** An in-memory TLS socket: the test plays the SIP server. */
class FakeSocket extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    this.localAddress = '10.0.0.5';
    this.localPort = 40000;
    this.writes = [];
    this.waiters = [];
  }

  write(data) {
    const text = String(data);
    if (this.waiters.length > 0) {
      this.waiters.shift()(text);
    } else {
      this.writes.push(text);
    }
  }

  /** Next message the client wrote. */
  next() {
    if (this.writes.length > 0) {
      return Promise.resolve(this.writes.shift());
    }
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  /** Feed bytes as if they came from the server. */
  feed(text) {
    this.emit('data', Buffer.from(text));
  }

  destroy() {
    this.destroyed = true;
    this.emit('close');
  }
}

const viaOf = (message) => /^Via: (.*)$/m.exec(message)[1];
const headerOf = (message, name) => new RegExp(`^${name}: (.*)$`, 'mi').exec(message)?.[1];

/** A response to a request the client wrote, echoing its Via/From/To/Call-ID/CSeq. */
function reply(request, statusLine, extra = [], via = viaOf(request)) {
  return [
    `SIP/2.0 ${statusLine}`,
    `Via: ${via}`,
    `From: ${headerOf(request, 'From')}`,
    `To: ${headerOf(request, 'To')};tag=srv`,
    `Call-ID: ${headerOf(request, 'Call-ID')}`,
    `CSeq: ${headerOf(request, 'CSeq')}`,
    ...extra,
    'Content-Length: 0',
    '',
    '',
  ].join('\r\n');
}

async function connectedClient() {
  const socket = new FakeSocket();
  const client = new SipClient({
    host: 'sip.urmet',
    username: 'auto',
    password: 'apw',
    realm: 'sip.urmet',
    socketFactory: (host, port, onConnect) => {
      assert.equal(host, 'sip.urmet');
      assert.equal(port, 5061);
      setImmediate(onConnect);
      return socket;
    },
  });
  await client.connect();
  return { client, socket };
}

test('SIP heads and challenges are parsed', () => {
  const head = parseSipHead('SIP/2.0 200 OK\r\nCall-ID: abc\r\nContent-Length: 0');
  assert.equal(head._start, 'SIP/2.0 200 OK');
  assert.equal(head['call-id'], 'abc');
  assert.deepEqual(parseChallenge('Digest realm="r", nonce="n,1", qop="auth", algorithm=MD5'), {
    realm: 'r',
    nonce: 'n,1',
    qop: 'auth',
    algorithm: 'MD5',
  });
});

test('the digest answer follows RFC 2617', () => {
  const ha1 = md5('u:r:p');
  const ha2 = md5('REGISTER:sip:r');
  const withQop = digestAuthorization({
    username: 'u',
    password: 'p',
    method: 'REGISTER',
    uri: 'sip:r',
    challenge: { realm: 'r', nonce: 'n', qop: 'auth', opaque: 'o' },
    cnonce: 'c',
  });
  assert.match(withQop, new RegExp(`response="${md5(`${ha1}:n:00000001:c:auth:${ha2}`)}"`));
  assert.match(withQop, /opaque="o"/);
  const plain = digestAuthorization({
    username: 'u',
    password: 'p',
    method: 'REGISTER',
    uri: 'sip:r',
    challenge: { realm: 'r', nonce: 'n' },
    cnonce: 'c',
  });
  assert.match(plain, new RegExp(`response="${md5(`${ha1}:n:${ha2}`)}"`));
  assert.doesNotMatch(plain, /qop/);
});

test('register answers the digest challenge and reads the granted expiry', async () => {
  const { client, socket } = await connectedClient();
  const registered = client.register();

  const first = await socket.next();
  assert.match(first, /^REGISTER sip:sip\.urmet;transport=tls SIP\/2\.0/);
  assert.doesNotMatch(first, /Authorization/);
  socket.feed(
    reply(first, '401 Unauthorized', ['WWW-Authenticate: Digest realm="sip.urmet", nonce="xyz"']),
  );

  const second = await socket.next();
  assert.match(second, /^Authorization: Digest username="auto"/m);
  const via = `${viaOf(second)};received=203.0.113.9;rport=61000`;
  socket.feed(
    reply(
      second,
      '200 OK',
      [`Contact: <sip:auto@x>;+sip.instance="<urn:uuid:${client.instanceId}>";expires=600`],
      via,
    ),
  );

  assert.equal(await registered, 200);
  assert.equal(client.grantedExpires, 600);
  assert.equal(client.dueForRegister(), false);
  assert.equal(client.dueForRegister(Date.now() + 301_000), true);
  assert.match(client.contact(), /203\.0\.113\.9:61000/, 'the public mapping is advertised');
  client.close();
});

test('a command waits for the reply carrying its id', async () => {
  const { client, socket } = await connectedClient();
  const sent = client.sendCommand('sip:gw@sip.urmet', { id: 42, type: 'open_door_req' });

  const message = await socket.next();
  assert.match(message, /^MESSAGE sip:gw@sip\.urmet SIP\/2\.0/);
  assert.match(message, /"type":"open_door_req"/);
  socket.feed(reply(message, '202 Accepted'));
  // The answer of the intercom: a separate MESSAGE, split across two chunks.
  const body = JSON.stringify({ id: 42, result: 0 });
  const inbound = [
    'MESSAGE sip:auto@10.0.0.5 SIP/2.0',
    'Via: SIP/2.0/TLS 198.51.100.1;branch=z9hG4bKsrv',
    'From: <sip:gw@sip.urmet>;tag=g',
    'To: <sip:auto@sip.urmet>',
    'Call-ID: inbound-1',
    'CSeq: 1 MESSAGE',
    `Content-Length: ${Buffer.byteLength(body)}`,
    '',
    body,
  ].join('\r\n');
  socket.feed(`\r\n\r\n${inbound.slice(0, 40)}`);
  socket.feed(inbound.slice(40));

  assert.deepEqual(await sent, { status: 202, reply: { id: 42, result: 0 } });
  assert.match(await socket.next(), /^SIP\/2\.0 200 OK/, 'the inbound MESSAGE is acknowledged');
  client.close();
});

test('an inbound call rings once and is never answered', async () => {
  const { client, socket } = await connectedClient();
  const invites = [];
  client.onInvite = (info) => invites.push(info);
  const invite = [
    'INVITE sip:chan3@10.0.0.5 SIP/2.0',
    'Via: SIP/2.0/TLS 198.51.100.1;branch=z9hG4bKinv',
    'Record-Route: <sip:proxy;lr>',
    'From: "Entrance" <sip:panel@sip.urmet>;tag=p',
    'To: <sip:chan3@sip.urmet>',
    'Call-ID: ring-1',
    'CSeq: 1 INVITE',
    'Content-Length: 0',
    '',
    '',
  ].join('\r\n');
  socket.feed(invite);
  socket.feed(invite); // retransmission

  assert.equal(invites.length, 1);
  assert.equal(invites[0].callId, 'ring-1');
  assert.match(await socket.next(), /^SIP\/2\.0 100 Trying/);
  const ringing = await socket.next();
  assert.match(ringing, /^SIP\/2\.0 180 Ringing/);
  assert.match(ringing, /^Record-Route: <sip:proxy;lr>$/m);
  assert.match(ringing, /^To: <sip:chan3@sip\.urmet>;tag=/m);

  socket.feed(invite.replace('INVITE sip', 'CANCEL sip').replace('1 INVITE', '1 CANCEL'));
  await socket.next(); // 100 of the retransmission
  await socket.next(); // 180 of the retransmission
  assert.match(await socket.next(), /^SIP\/2\.0 200 OK/);
  assert.match(await socket.next(), /^SIP\/2\.0 487 Request Terminated/);
  assert.ok(!socket.writes.some((write) => / 200 OK[\s\S]*INVITE/.test(write)), 'never answered');
  client.close();
});

test('a closed connection fails the pending requests at once', async () => {
  const { client, socket } = await connectedClient();
  client.close();
  assert.equal(client.alive(), false);
  assert.equal(socket.destroyed, true);
  assert.deepEqual(await client.sendCommand('sip:gw@sip.urmet', { id: 1 }), {
    status: 0,
    reply: null,
  });
});

test('a connection error before the handshake rejects connect', async () => {
  const socket = new FakeSocket();
  const client = new SipClient({
    host: 'sip.urmet',
    username: 'u',
    password: 'p',
    realm: 'sip.urmet',
    socketFactory: () => {
      setImmediate(() => socket.emit('error', new Error('ECONNREFUSED')));
      return socket;
    },
  });
  await assert.rejects(client.connect(), /ECONNREFUSED/);
});
