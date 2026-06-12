// Flash cross-domain policy server on port 10090
// Flash sends <policy-file-request/>\0 — we reply with the full policy XML then close.
const net = require('net');

const POLICY = `<?xml version="1.0"?>\n<!DOCTYPE cross-domain-policy SYSTEM "http://www.adobe.com/xml/dtds/cross-domain-policy.dtd">\n<cross-domain-policy>\n  <allow-access-from domain="*" to-ports="*" secure="false"/>\n  <site-control permitted-cross-domain-policies="all"/>\n</cross-domain-policy>\0`;

const server = net.createServer(socket => {
    socket.once('data', () => {
        socket.write(POLICY);
        socket.end();
    });
    socket.setTimeout(5000, () => socket.destroy());
});

server.listen(10090, '0.0.0.0', () => {
    console.log('[policy] Flash policy server listening on :10090');
});

server.on('error', err => {
    if (err.code === 'EADDRINUSE') {
        console.log('[policy] Port 10090 already in use — skipping');
    } else {
        console.error('[policy]', err.message);
    }
});
