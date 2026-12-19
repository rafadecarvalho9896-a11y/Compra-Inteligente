// One QueryClient for the whole app; the provider in app/_layout.tsx uses
// this instance. Import it for cache calls outside components, for example
// queryClient.invalidateQueries or setQueryData in websocket or push
// handlers; inside components useQueryClient() returns this same instance.
import { QueryClient } from "@tanstack/react-query";

// staleTime de 30s: voltar a uma tela mostra o cache na hora e atualiza por
// trás, em vez de esperar o servidor gratuito a cada navegação.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000 } },
});
