const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('spt', Object.freeze({
  getRaidWeaponContext: () => ipcRenderer.invoke('raid-weapon:context'),
  getWeaponCatalog: () => ipcRenderer.invoke('raid-weapon:catalog'),
  previewWeaponBuild: build => ipcRenderer.invoke('raid-weapon:preview', build),
  getItemIcons: ids => ipcRenderer.invoke('raid-weapon:icons', ids),
  placeRaidWeapon: build => ipcRenderer.invoke('raid-weapon:place', build),
  cancelRaidWeapon: () => ipcRenderer.invoke('raid-weapon:cancel')
}));
