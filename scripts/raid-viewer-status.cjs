const net = require('node:net');
const socket = net.connect(47612, '127.0.0.1', () => socket.write('{"action":"status"}\n'));
let response = '';
socket.setTimeout(5000);
socket.on('data', bytes => { response += bytes; if (response.includes('\n')) socket.end(); });
socket.on('end', () => {
  const state = JSON.parse(response.trim());
  console.log(JSON.stringify({ state: state.state, cameraPosition: state.cameraPosition,
    cameraForward: state.cameraForward, objects: state.objects, meshes: state.meshes, message: state.message }));
});
socket.on('error', error => { console.error(error.message); process.exitCode = 1; });
