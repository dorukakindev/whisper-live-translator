const { contextBridge, ipcRenderer } = require('electron');

// Not: window-minimize/maximize/close kaldirildi -- main process'te ipcMain.handle
// karsiligi yoktu ve UI bunlari hic cagirmiyordu (native baslik cubugu kullaniliyor).
// APP_TOKEN'i sayfaya yalniz Electron penceresinde gorunur kil: main.js
// 'get-app-token' senkron IPC'si uzerinden verir; backend HTML'e tokeni
// gomdugu icin ayni makinedeki herhangi bir surecin `curl localhost:5000/`
// ile tokeni okumasi engellenir (sayfa electronAPI.appToken'a duser).
// argv'ye yazmiyoruz: /proc cmdline uzerinden yerel sizinti olurdu.
const _appToken = ipcRenderer.sendSync('get-app-token') || '';

let overlayCommandListener = null;  // onOverlayCommand'in tek etkin dinleyicisi

contextBridge.exposeInMainWorld('electronAPI', {
    isDev: (process.env.DEBUG || '').trim() === '*',
    platform: process.platform,
    appToken: _appToken,
    onOpenSettings: callback => {
        ipcRenderer.on('open-settings', () => callback());
    },
    overlayControl: action => ipcRenderer.invoke('overlay-control', action),
    // 'Verilerim nerede' klasorunu ac; yol main surecte sabittir.
    openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
    // Arayuz dili: tepsi/iletisim kutusu metinleri icin {language, strings} tablosu.
    setUiLanguage: table => ipcRenderer.send('ui-language', table),
    onOverlayState: callback => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on('overlay-state', listener);
        return () => ipcRenderer.removeListener('overlay-state', listener);
    },
    // Ana surecten overlay'e komut (or. 'Anlamadim' kisayolu). Tek dinleyici:
    // yeni kayit oncekinin yerini alir; aksi halde her komut (sesli kalip
    // dahil) kayit sayisi kadar calisirdi.
    onOverlayCommand: callback => {
        if (overlayCommandListener) ipcRenderer.removeListener('overlay-command', overlayCommandListener);
        const listener = (_event, command) => callback(command);
        overlayCommandListener = listener;
        ipcRenderer.on('overlay-command', listener);
        return () => {
            ipcRenderer.removeListener('overlay-command', listener);
            if (overlayCommandListener === listener) overlayCommandListener = null;
        };
    }
});
