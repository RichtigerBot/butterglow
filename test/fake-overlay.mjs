// A tiny stand-in for Smart Overlay in the tests: WebSocket server on 127.0.0.1 (only what the protocol needs:
// handshake, text and binary messages, close). Checks the extension's origin like the real overlay.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// `port` 0 takes a free one; the result's `port` says which.
export async function startFakeOverlay({ port = 0, origin }) {
  const events = { origins: [], texts: [], pictures: [], closes: [] };
  let client = null;

  const server = createServer((request, response) => response.writeHead(426).end());
  server.on('upgrade', (request, socket) => {
    events.origins.push(request.headers.origin ?? null);
    if (request.url !== '/butterglow' || request.headers.origin !== origin) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    client = socket;
    let buffer = Buffer.alloc(0);
    let fragments = [];
    let fragmentType = 0;
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 2) return;
        const fin = buffer[0] & 0x80;
        const opcode = buffer[0] & 0x0f;
        let length = buffer[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (buffer.length < offset + 4 + length) return;
        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        buffer = buffer.subarray(offset + 4 + length);
        if (opcode === 8) {
          events.closes.push(payload.length >= 2 ? payload.readUInt16BE(0) : 1005);
          socket.end();
          client = null;
          return;
        }
        if (opcode === 9 || opcode === 10) continue;
        if (opcode !== 0) fragmentType = opcode;
        fragments.push(payload);
        if (!fin) continue;
        const message = Buffer.concat(fragments);
        fragments = [];
        if (fragmentType === 1) events.texts.push(JSON.parse(message.toString('utf8')));
        else events.pictures.push(message);
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((done) => server.listen(port, '127.0.0.1', done));

  function frame(opcode, payload) {
    const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 255]);
    client?.write(Buffer.concat([head, payload]));
  }
  return {
    events,
    port: server.address().port,
    get connected() {
      return client !== null;
    },
    send: (message) => frame(1, Buffer.from(JSON.stringify(message))),
    close(code) {
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code);
      frame(8, payload);
      client?.end();
      client = null;
    },
    stop: () => new Promise((done) => server.close(done)),
  };
}
