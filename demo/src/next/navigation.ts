import { useMemo } from "react";
import { NotFoundSignal, useRoute } from "../router";

// next/navigation, on top of the demo router.
export const usePathname = () => useRoute().pathname;
export const useParams = () => useRoute().params;

export function useSearchParams() {
  const { search } = useRoute();
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function notFound(): never {
  throw new NotFoundSignal();
}
