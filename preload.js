const { contextBridge, ipcRenderer } = require('electron');

// Not: window-minimize/maximize/close kaldirildi -- main process'te ipcMain.handle
// karsiligi yoktu ve UI bunlari hic cagirmiyordu (native baslik cubugu kullaniliyor).
// APP_TOKEN'i sayfaya yalniz Electron penceresinde gorunur kil: main.js
// additionalArguments ile renderer argv'sine ekler; backend HTML'e tokeni
// gomdugu icin ayni makinedeki herhangi bir surecin `curl localhost:5000/`
// ile tokeni okumasi engellenir (sayfa electronAPI.appToken'a duser).
const _tokenArg = (process.argv || []).find(a => a.startsWith('--whisper-app-token='));
const _appToken = _tokenArg ? _tokenArg.slice('--whisper-app-token='.length) : '';

contextBridge.exposeInMainWorld('electronAPI', {
    isDev: (process.env.DEBUG || '').trim() === '*',
    platform: process.platform,
    appToken: _appToken,
    overlayControl: action => ipcRenderer.invoke('overlay-control', action),
    onOverlayState: callback => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on('overlay-state', listener);
        return () => ipcRenderer.removeListener('overlay-state', listener);
    }
});
