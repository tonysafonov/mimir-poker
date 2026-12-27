import { useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { hashDialogClose } from '@/lib/hash-dialog';

/**
 * Closes the dialog the URL's hash opened (lib/hash-dialog.ts): Back over the entry the app pushed
 * for it, else the same screen without the hash, in place. A second close before Back has landed
 * does nothing (it would go back one entry more).
 */
export function useHashDialogClose(): () => void {
  const location = useLocation();
  const navigate = useNavigate();
  const goingBack = useRef<string | null>(null);
  return useCallback(() => {
    if (goingBack.current === location.key) return;
    const close = hashDialogClose(location);
    if (close.back) {
      goingBack.current = location.key;
      navigate(-1);
    } else {
      navigate(close.to, { replace: true, state: close.state });
    }
  }, [location, navigate]);
}
