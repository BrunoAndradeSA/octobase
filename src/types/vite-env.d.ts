/* Tipos do Vite para import.meta.env — o projeto não inclui vite/client
   (tsconfig types: ["node"]). Permite a forma canônica `import.meta.env.DEV`,
   que o Vite substitui estaticamente no build (tree-shaking do probe em prod). */
interface ImportMeta {
  readonly env: {
    readonly DEV: boolean;
  };
}
