import { contextBridge } from "electron";

/** The renderer talks to the embedded API over HTTP; nothing else is exposed. */
contextBridge.exposeInMainWorld("harnessDesktop", {
  version: process.versions.electron
});
