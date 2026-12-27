// Runs sandboxed, in a world of its own beside the page. It may import nothing but `electron`
// (types aside), and it gives the page nothing but the bridge.
import { contextBridge, ipcRenderer } from 'electron';
import { API_CHANNEL, type Bridge } from '../bridge.ts';

const bridge: Bridge = { call: (method, args) => ipcRenderer.invoke(API_CHANNEL, method, args) };

contextBridge.exposeInMainWorld('bridge', bridge);
