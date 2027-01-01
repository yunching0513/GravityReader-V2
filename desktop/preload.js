// Minimal, safe bridge. The renderer only needs a couple of native niceties
// (reveal a generated audiobook in Finder); everything else stays sandboxed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gr', {
    reveal: (path) => ipcRenderer.invoke('gr:reveal', path),
    onOpen: (callback) => {
        const receive = (_event, url) => callback(url);
        ipcRenderer.on('gr:open', receive);
        ipcRenderer.send('gr:listening');
        return () => ipcRenderer.removeListener('gr:open', receive);
    },
    ...(process.platform === 'darwin' && {
        writeInTyper: (seed, id) => ipcRenderer.invoke('gr:typer', seed, id),
    }),
});
