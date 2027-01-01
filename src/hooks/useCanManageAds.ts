import { useAuth } from '@/contexts/AuthContext';

/** Owner or company admin, the same rule the Meta functions enforce. */
export function useCanManageAds() {
  const { isAdmin, roles } = useAuth();
  return isAdmin || roles.some((r) => r.role === 'owner');
}
