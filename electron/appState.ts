/* Estado de processo compartilhado entre shell, debug e IPC: janela principal,
   flag de encerramento e decisão de transação no quit. Extraído do main.ts no G1. */
import type { BrowserWindow } from 'electron';
import type { OracleSession } from './oracleSessions';

let mainWindow: BrowserWindow | null = null;
let quitting = false;
let quitCommitSessions: OracleSession[] = [];
let quitTxDecision: 'commit' | 'rollback' | null = null;

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}
export function setMainWindow(win: BrowserWindow | null): void {
  mainWindow = win;
}
export function isQuitting(): boolean {
  return quitting;
}
export function setQuitting(value: boolean): void {
  quitting = value;
}
export function getQuitCommitSessions(): OracleSession[] {
  return quitCommitSessions;
}
export function setQuitCommitSessions(list: OracleSession[]): void {
  quitCommitSessions = list;
}
export function getQuitTxDecision(): 'commit' | 'rollback' | null {
  return quitTxDecision;
}
export function setQuitTxDecision(value: 'commit' | 'rollback' | null): void {
  quitTxDecision = value;
}
