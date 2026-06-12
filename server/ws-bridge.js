const WebSocket = require('ws');
const net = require('net');

const WS_PORT = 8282;
const CHAT_HOST = '127.0.0.1';
const CHAT_PORT = 1337;

const wss = new WebSocket.Server({ port: WS_PORT });
console.log(`[ws-bridge] Listening on ws://0.0.0.0:${WS_PORT} → TCP ${CHAT_HOST}:${CHAT_PORT}`);

wss.on('connection', (ws, req) => {
    const clientIp = req.socket.remoteAddress;
    const id = Math.random().toString(36).slice(2, 6);
    console.log(`[${id}] WS connected from ${clientIp}`);

    const tcp = new net.Socket();
    let connected = false;
    let pending = [];

    tcp.connect(CHAT_PORT, CHAT_HOST, () => {
        connected = true;
        console.log(`[${id}] TCP connected`);
        for (const msg of pending) {
            console.log(`[${id}] WS→TCP (queued): ${msg.toString().replace(/\0/g,'\\0')}`);
            tcp.write(msg);
        }
        pending = [];
    });

    // Ruffle → server (Ruffle may send binary or text)
    ws.on('message', (data, isBinary) => {
        // Normalize to Buffer
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        const str = buf.toString('binary');
        // Ensure null-terminated
        const msg = str.endsWith('\0') ? buf : Buffer.from(str + '\0', 'binary');

        if (!connected) {
            console.log(`[${id}] WS→queue (TCP not ready): ${str.replace(/\0/g,'\\0')}`);
            pending.push(msg);
            return;
        }
        console.log(`[${id}] WS→TCP: ${str.replace(/\0/g,'\\0')}`);
        tcp.write(msg);
    });

    // server → Ruffle: send as binary frames with null terminator (Ruffle expects binary)
    let buffer = Buffer.alloc(0);
    tcp.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        // Split on null bytes
        let start = 0;
        for (let i = 0; i < buffer.length; i++) {
            if (buffer[i] === 0) {
                const packet = buffer.slice(start, i);
                start = i + 1;
                if (packet.length > 0) {
                    const pktStr = packet.toString('binary').trim();
                    if (pktStr.length > 0) {
                        console.log(`[${id}] TCP→WS: ${pktStr.replace(/\0/g,'\\0')}`);
                        if (ws.readyState === WebSocket.OPEN) {
                            // Send as binary frame with null terminator (Ruffle protocol)
                            ws.send(Buffer.concat([packet, Buffer.from([0])]), { binary: true });
                        }
                    }
                }
            }
        }
        buffer = buffer.slice(start);
    });

    tcp.on('close', () => {
        connected = false;
        console.log(`[${id}] TCP closed`);
        if (ws.readyState === WebSocket.OPEN) ws.close();
    });

    tcp.on('error', (err) => {
        console.error(`[${id}] TCP error: ${err.message}`);
        if (ws.readyState === WebSocket.OPEN) ws.close();
    });

    ws.on('close', () => {
        console.log(`[${id}] WS closed`);
        tcp.destroy();
    });

    ws.on('error', (err) => {
        console.error(`[${id}] WS error: ${err.message}`);
        tcp.destroy();
    });
});
