import { useEffect, useState } from 'react';

/** The current time, renewed while the page is open and at once when it is opened again. */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(new Date());
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') update();
    };
    const id = setInterval(update, intervalMs);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [intervalMs]);
  return now;
}
