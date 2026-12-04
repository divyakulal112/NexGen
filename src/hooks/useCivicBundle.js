import { useCallback, useEffect, useState } from 'react';
import { fetchCivicBundle } from '../services/civicService.js';

export function useCivicBundle(profile, { onLoaded } = {}) {
  const [bundle, setBundle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchCivicBundle(profile)
      .then((data) => {
        if (cancelled) return;
        setBundle(data);
        setError('');
        if (onLoaded) onLoaded(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Failed to load data.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [profile, onLoaded]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchCivicBundle(profile);
      setBundle(data);
      if (onLoaded) onLoaded(data);
    } catch (err) {
      setError(err.message || 'Failed to refresh data.');
    } finally {
      setLoading(false);
    }
  }, [profile, onLoaded]);

  return { bundle, loading, error, setError, reload };
}
