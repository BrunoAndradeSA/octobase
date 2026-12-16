/* Helpers de UI nativa do processo principal usados por IPC de arquivos,
   exportação e LOB. Extraído do main.ts no G1. */
import { BrowserWindow } from 'electron';

export function dialogWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}
