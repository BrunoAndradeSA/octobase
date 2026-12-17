/* Conversão PublicConnection → SaveDraft, compartilhada entre o controller de
   conexões e o prompt de senha do modal de objetos inválidos (re-salvar senha
   com "Salvar senha nesta conexão"). */
import type { PublicConnection, SaveDraft } from './types';

export function toDraft(c: PublicConnection): SaveDraft {
  return {
    id: c.id,
    name: c.name,
    user: c.user,
    connectionType: c.connectionType,
    host: c.host,
    port: c.port,
    serviceName: c.serviceName,
    tnsAlias: c.tnsAlias,
    tnsAdmin: c.tnsAdmin,
    privilege: c.privilege,
    color: c.color,
    savePassword: c.savePassword,
    password: '',
    folderId: c.folderId,
  };
}
