import { useQuery } from "@tanstack/react-query";
import { fetchReviewAllowance } from "../api/billing";

export function useReviewAllowance(owner: string | null, online: boolean) {
  const query = useQuery({
    queryKey: ["reviewAllowance", owner],
    queryFn: fetchReviewAllowance,
    enabled: !!owner && online,
    staleTime: 0,
  });
  return online && owner && !query.isError ? query.data : null;
}
