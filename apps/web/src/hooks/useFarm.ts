import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';

export function useFarm(farmId: string | null | undefined) {
  return useQuery({
    queryKey: ['farm-detail', farmId],
    queryFn: async () => (await api.get(`/farms/${farmId}`)).data.data,
    enabled: Boolean(farmId),
  });
}
