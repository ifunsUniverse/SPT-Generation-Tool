const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('questTree', Object.freeze({
  data: () => ipcRenderer.invoke('quest-tree:data'),
  imports: id => ipcRenderer.invoke('quest-tree:imports',id),
  importLayout: (id, positions, version) => ipcRenderer.invoke('quest-tree:import-layout',id,positions,version),
  importLink: (id, input) => ipcRenderer.invoke('quest-tree:import-link',id,input),
  planning: (id,input) => ipcRenderer.invoke('quest-tree:planning',id,input),
  onImportsChanged: callback => subscribe('quest-tree:imports-changed',callback),
  layout: value => ipcRenderer.invoke('quest-tree:layout', value),
  prerequisite: input => ipcRenderer.invoke('quest-tree:prerequisite', input),
  edit: input => ipcRenderer.invoke('quest-tree:edit', input),
  onContext: callback => subscribe('quest-tree:context', callback),
  onRefresh: callback => subscribe('quest-tree:refresh', callback)
}));
