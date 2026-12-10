/* ============================================================================
   Opções do driver para uma conexão salva (PRD-003).

   `configDir` NÃO pertence mais ao caminho de conexão: no thick global ele é
   único no processo e vai apenas para `initOracleClient`, em oracleClient.ts.
   O alias TNS é resolvido antes, em `connectionTarget.ts`, para que open,
   test, debug e DDL compartilhem exatamente o mesmo caminho.
   ========================================================================== */

export type DriverTarget = {
  connectString: string;
  tnsAdmin?: string;
};

export type DriverConnectOptions = {
  user: string;
  password: string;
  connectString: string;
  privilege?: number;
};

export function driverConnectOptions(
  target: DriverTarget,
  user: string,
  password: string,
  privilege?: number,
): DriverConnectOptions {
  const options: DriverConnectOptions = {
    user,
    password,
    connectString: target.connectString,
  };
  if (privilege !== undefined) options.privilege = privilege;
  return options;
}
