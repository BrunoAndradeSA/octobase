/* Registro comum de IPC do main: valida origem confiável (file:// na build ou
   URL do Vite em dev) e o schema runtime de cada canal (M18). Extraído do
   main.ts no G1. */
import { ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { assertIpcChannel, validateIpcArgs } from './ipcSchema';

export function isTrustedSenderUrl(url: string): boolean {
  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) return url.startsWith(dev);
  return url.startsWith('file://');
}

export function senderUrl(event: IpcMainInvokeEvent): string {
  try {
    return event.senderFrame?.url || event.sender.getURL() || '';
  } catch {
    return '';
  }
}

/** Registro de IPC com validação de origem e schema runtime dos payloads (M18). */
export function handleIpc(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => any,
): void {
  assertIpcChannel(channel);
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSenderUrl(senderUrl(event))) {
      throw new Error(`IPC bloqueado para documento não confiável (${channel}).`);
    }
    validateIpcArgs(channel, args);
    return listener(event, ...args);
  });
}
